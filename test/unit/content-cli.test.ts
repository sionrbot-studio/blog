import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, relative, win32 } from 'node:path';
import { parseFrontmatter as parseAstroFrontmatter } from 'astro/markdown';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  buildBatchCommitMessage,
  createArticle,
  deleteArticle,
  findIncomingArticleReferences,
  initContentDir,
  isInsideContentRoot,
  parseFrontmatter,
  setArticleDraft,
  setFrontmatterBoolean,
  validateContentDir,
} from '../../scripts/content-lib';
import { parseGitHubRepoFromRemoteUrl } from '../../scripts/github-remote';
import { projectRoot } from '../support/build-fixture';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'content-cli-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeValidContentDir(): string {
  const dir = makeTempDir();
  mkdirSync(join(dir, 'blog'), { recursive: true });
  mkdirSync(join(dir, 'pages'), { recursive: true });
  writeFileSync(
    join(dir, 'pages/about.mdx'),
    '---\ntitle: About\ndescription: About the author\n---\n\nHello.\n',
  );
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('frontmatter parser and boolean updater', () => {
  test('parses single/double quoted strings, colons, booleans, inline and block arrays', () => {
    const parsed = parseFrontmatter(
      [
        '---',
        "title: 'Notes: A ''Quoted'' Title'",
        'description: "Reposted from https://example.com/a:b"',
        'pubDate: 2026-12-01',
        'lang: zh-Hans',
        'draft: true',
        'tags: [\'reading\', privacy, "开源"]',
        '---',
        '',
        'Body paragraph.',
      ].join('\n'),
    );
    expect(parsed.data).toEqual({
      title: "Notes: A 'Quoted' Title",
      description: 'Reposted from https://example.com/a:b',
      pubDate: new Date('2026-12-01'),
      lang: 'zh-Hans',
      draft: true,
      tags: ['reading', 'privacy', '开源'],
    });
    expect(parsed.body).toBe('\nBody paragraph.');

    const blockList = parseFrontmatter(
      ['---', 'title: Block list', 'tags:', '  - alpha', "  - 'beta'", '---', 'Body'].join('\n'),
    );
    expect(blockList.data.tags).toEqual(['alpha', 'beta']);
  });

  test.each([
    'title: >\n  Folded\n  title\ndraft: false # published',
    'title: 2026-01-01\npubDate: 2026-12-01',
    "defaults: &base {title: 'Title', draft: true}\n<<: *base",
    'description: |\n  End with newline',
  ])('agrees with Astro on YAML values: %s', (yaml) => {
    const source = '---\n' + yaml + '\n---\nBody';
    expect(parseFrontmatter(source).data).toEqual(parseAstroFrontmatter(source).frontmatter);
  });

  test.each(['title: First\ntitle: Last', 'draft: true\n"draft": false'])(
    'rejects duplicate keys like Astro: %s',
    (yaml) => {
      const source = '---\n' + yaml + '\n---\nBody';
      expect(() => parseAstroFrontmatter(source)).toThrow();
      expect(() => parseFrontmatter(source)).toThrow();
      expect(() => setFrontmatterBoolean(source, 'draft', false)).toThrow();
    },
  );

  test.each(['"draft"', "'draft'"])('updates %s without duplicating the key', (key) => {
    const dir = makeValidContentDir();
    const path = join(dir, 'blog/quoted.mdx');
    const source =
      '---\ntitle: >\n  A folded\n  title\ntags: [one,two]\n' + key + ': false # keep\n---\nBody\n';
    writeFileSync(path, source);
    setArticleDraft(dir, 'quoted', true);
    expect(readFileSync(path, 'utf8')).toBe(source.replace('false', 'true'));
    setArticleDraft(dir, 'quoted', false);
    expect(readFileSync(path, 'utf8')).toBe(source);
  });

  test('inserts a flag without reformatting other fields or dropping comments', () => {
    const source = '---\ntags: [one,two]\n# keep\n---\nBody';
    expect(setFrontmatterBoolean(source, 'draft', true)).toBe(
      source.replace('# keep', 'draft: true\n# keep'),
    );
    const flow = setFrontmatterBoolean('---\n{title: Test}\n---\nBody', 'draft', true);
    expect(parseFrontmatter(flow).data).toEqual({ title: 'Test', draft: true });
  });

  test('toggles or inserts draft flag without clobbering body content', () => {
    const base = '---\ntitle: Test\npubDate: 2026-01-01\n---\n\nBody.\n';
    const drafted = setFrontmatterBoolean(base, 'draft', true);
    expect(drafted).toContain('draft: true\n---');
    expect(setFrontmatterBoolean(drafted, 'draft', false)).toContain('draft: false\n---');
  });
});

describe('content collection validation', () => {
  test('validates src/content fixture articles cleanly', () => {
    const target = makeTempDir('content-init-');
    const result = initContentDir({
      targetDir: target,
      sourceContentDir: join(projectRoot, 'src/content'),
      initGit: false,
    });
    expect(result.copiedBlogFiles).toBeGreaterThan(0);
    expect(result.copiedPages).toBe(1);
    expect(readFileSync(join(target, 'README.md'), 'utf8')).toContain('unpublish|republish|delete');

    const validation = validateContentDir(target);
    expect(validation.ok, JSON.stringify(validation.errors)).toBe(true);
    expect(validation.pages.map((page) => page.id)).toEqual(['about']);
  });

  test('rejects invalid schema fields, missing heroAlt, duplicate slugs, and broken internal links', () => {
    const dir = makeValidContentDir();
    // Invalid description (>160 chars) & invalid lang
    writeFileSync(
      join(dir, 'blog/bad-meta.mdx'),
      [
        '---',
        'title: Bad Meta',
        `description: '${'x'.repeat(161)}'`,
        'pubDate: 2026-12-01',
        'lang: not_a_locale',
        '---',
        'Body',
      ].join('\n'),
    );
    // Missing heroAlt
    writeFileSync(
      join(dir, 'blog/bad-hero.mdx'),
      [
        '---',
        'title: Bad Hero',
        'description: Short description',
        'pubDate: 2026-12-01',
        'heroImage: ./cover.png',
        '---',
        'Body',
      ].join('\n'),
    );
    // Duplicate slug across flat file and bundle
    mkdirSync(join(dir, 'blog/dup-slug'), { recursive: true });
    const validBody =
      '---\ntitle: Valid\ndescription: Ok\npubDate: 2026-12-01\n---\nSee [broken](/articles/nonexistent/).\n';
    writeFileSync(join(dir, 'blog/dup-slug.mdx'), validBody);
    writeFileSync(join(dir, 'blog/dup-slug/index.mdx'), validBody);

    const result = validateContentDir(dir);
    expect(result.ok).toBe(false);
    const messages = result.errors.map((e) => `${e.file}:${e.field ?? ''}:${e.message}`).join('\n');
    expect(messages).toContain('bad-meta.mdx:description:');
    expect(messages).toContain('bad-meta.mdx:lang:');
    expect(messages).toContain('bad-hero.mdx:heroAlt:');
    expect(messages).toContain('Duplicate article slug "dup-slug"');
    expect(messages).toContain('Broken internal article link "/articles/nonexistent/"');
  });

  test('rejects an existing regular hero image outside the collection', () => {
    const dir = makeValidContentDir();
    const outside = join(makeTempDir(), 'outside.png');
    cpSync(join(projectRoot, 'src/assets/og-default.png'), outside);
    const target = relative(join(dir, 'blog'), outside).replaceAll('\\', '/');
    writeFileSync(
      join(dir, 'blog/outside.md'),
      '---\ntitle: Outside\ndescription: Test\npubDate: 2026-01-01\nheroAlt: Outside\nheroImage: ' +
        target +
        '\n---\n',
    );
    expect(validateContentDir(dir).errors).toEqual([
      {
        file: 'blog/outside.md',
        field: 'heroImage',
        message: expect.stringContaining('escapes the content directory boundary'),
      },
    ]);
  });

  test('recognizes native descendants and rejects parent, sibling and different drive paths', () => {
    for (const paths of [posix, win32]) {
      const root = paths === win32 ? 'C:\\collection' : '/collection';
      expect(isInsideContentRoot(root, paths.join(root, 'blog', '..cover.png'), paths)).toBe(true);
      expect(isInsideContentRoot(root, paths.dirname(root), paths)).toBe(false);
      expect(isInsideContentRoot(root, paths.join(root + '-other', 'cover.png'), paths)).toBe(
        false,
      );
    }
    expect(isInsideContentRoot('C:\\content', 'D:\\cover.png', win32)).toBe(false);
  });

  test('reports malformed image escapes alongside other issues and accepts encoded names', () => {
    const dir = makeValidContentDir();
    writeFileSync(join(dir, 'blog/a b.png'), 'image');
    writeFileSync(
      join(dir, 'blog/images.md'),
      [
        '---',
        'title: Images',
        'description: Test',
        'pubDate: 2026-01-01',
        'heroImage: ./100%.png',
        'heroAlt: Cover',
        '---',
        '![bad](./%ZZ.png) ![good](./a%20b.png) ![missing][pic]',
        '',
        '[pic]: ./missing(1).png',
      ].join('\n'),
    );
    expect(validateContentDir(dir).errors).toEqual([
      {
        file: 'blog/images.md',
        field: 'heroImage',
        message: expect.stringContaining('./100%.png'),
      },
      { file: 'blog/images.md', field: 'body', message: expect.stringContaining('./%ZZ.png') },
      {
        file: 'blog/images.md',
        field: 'body',
        message: expect.stringContaining('./missing(1).png'),
      },
    ]);
  });

  test('checks titled article links in folded-title posts during validation and deletion', () => {
    const dir = makeValidContentDir();
    writeFileSync(
      join(dir, 'blog/source.md'),
      [
        '---',
        'title: >',
        '  A folded',
        '  title',
        'description: Test',
        'pubDate: 2026-01-01',
        'draft: false # public',
        '---',
        '[one](/articles/one/ "author\'s guide") [two](/articles/two/ (guide))',
        '`[code](/articles/ignored/)`',
      ].join('\n'),
    );
    expect(validateContentDir(dir).errors.map((issue) => issue.message)).toEqual([
      expect.stringContaining('/articles/one/'),
      expect.stringContaining('/articles/two/'),
    ]);
    for (const slug of ['one', 'two'])
      expect(findIncomingArticleReferences(dir, slug)).toEqual(['blog/source.md']);
  });

  test('accepts co-located bundle hero images and rejects symlinks escaping the content root', () => {
    const dir = makeValidContentDir();
    mkdirSync(join(dir, 'blog/with-hero'), { recursive: true });
    cpSync(join(projectRoot, 'src/assets/og-default.png'), join(dir, 'blog/with-hero/cover.png'));
    writeFileSync(
      join(dir, 'blog/with-hero/index.mdx'),
      [
        '---',
        'title: With Hero',
        'description: Bundle article with co-located image.',
        'pubDate: 2026-12-01',
        'heroImage: ./cover.png',
        'heroAlt: Cover image',
        '---',
        'Body.',
      ].join('\n'),
    );
    expect(validateContentDir(dir).ok).toBe(true);

    // Replace with symlink pointing outside content dir
    rmSync(join(dir, 'blog/with-hero/cover.png'));
    symlinkSync(
      join(projectRoot, 'src/assets/og-default.png'),
      join(dir, 'blog/with-hero/cover.png'),
    );
    const symlinkResult = validateContentDir(dir);
    expect(symlinkResult.ok).toBe(false);
    expect(symlinkResult.errors[0]?.message).toContain('regular file');
  });
});

describe('content Git commands', () => {
  function runContent(dir: string, command: string, ...args: string[]) {
    return spawnSync(process.execPath, ['scripts/content.ts', command, '--dir', dir, ...args], {
      encoding: 'utf8',
    });
  }

  test('status fails for missing directories and directories without their own checkout', () => {
    const dir = makeTempDir();
    for (const path of [dir, join(dir, 'missing')]) {
      const result = runContent(path, 'status');
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('not a git repository');
      expect(result.stdout).not.toContain('Clean');
    }
  });

  test('status supports worktrees and publish rejects detached HEAD before staging', () => {
    const dir = makeValidContentDir();
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
    createArticle(dir, { slug: 'fixture' });
    git('init', '-b', 'main');
    git('add', '.');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      'fixture',
    );
    expect(runContent(dir, 'publish', '--dry-run').stdout).toContain(
      '-f code_ref=main -f content_ref=<pushed-sha>',
    );
    const worktree = join(makeTempDir(), 'detached');
    git('worktree', 'add', '--detach', worktree);
    expect(runContent(worktree, 'status').stdout).toContain('Clean');
    writeFileSync(join(worktree, 'new.txt'), 'pending');
    const result = runContent(worktree, 'publish', '--no-deploy');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('detached HEAD');
    expect(git('-C', worktree, 'status', '--porcelain')).toBe('?? new.txt');
  });
});

describe('article lifecycle mutations (create, unpublish, republish, delete)', () => {
  test('supports creating flat/bundle articles, unpublishing, link-guarded deletion, and batch commit summary', () => {
    const dir = makeValidContentDir();
    const flatPath = createArticle(dir, {
      slug: 'first-post',
      title: 'First Post',
      description: 'An introductory post.',
      lang: 'en',
      tags: ['notes', 'craft'],
      pubDate: '2026-12-10',
    });
    expect(existsSync(flatPath)).toBe(true);

    const bundlePath = createArticle(dir, {
      slug: 'second-post',
      title: 'Second Post',
      description: 'Links to first post.',
      bundle: true,
      pubDate: '2026-12-11',
    });
    writeFileSync(
      bundlePath,
      `${readFileSync(bundlePath, 'utf8')}\nRead [first](/articles/first-post/).\n`,
    );
    expect(validateContentDir(dir).ok).toBe(true);

    // Deleting first-post while second-post links to it should fail without --force
    expect(() => deleteArticle(dir, 'first-post')).toThrow('referenced by');

    // Unpublishing first-post succeeds with warning and causes validateContentDir to catch link to draft
    const unpublished = setArticleDraft(dir, 'first-post', true);
    expect(unpublished.incomingRefs).toEqual(['blog/second-post/index.mdx']);
    expect(validateContentDir(dir).ok).toBe(false);

    // Republish restores validity
    setArticleDraft(dir, 'first-post', false);
    expect(validateContentDir(dir).ok).toBe(true);

    // Deleting bundle removes entire bundle directory; then first-post can be deleted cleanly
    deleteArticle(dir, 'second-post');
    expect(existsSync(join(dir, 'blog/second-post'))).toBe(false);
    deleteArticle(dir, 'first-post');
    expect(existsSync(flatPath)).toBe(false);
    expect(validateContentDir(dir).ok).toBe(true);
  });

  test('formats batch commit messages and parses GitHub remote URLs', () => {
    expect(
      buildBatchCommitMessage([
        { code: '??', path: 'blog/a.mdx' },
        { code: 'M', path: 'pages/about.mdx' },
        { code: 'D', path: 'blog/old.mdx' },
      ]),
    ).toBe('content: publish batch (+1 ~1 -1)');

    expect(parseGitHubRepoFromRemoteUrl('https://github.com/sionrbot-studio/blog.git')).toBe(
      'sionrbot-studio/blog',
    );
    expect(parseGitHubRepoFromRemoteUrl('git@github.com:sionrbot-studio/content.git')).toBe(
      'sionrbot-studio/content',
    );
  });
});
