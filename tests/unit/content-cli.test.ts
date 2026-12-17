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
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  buildBatchCommitMessage,
  createArticle,
  deleteArticle,
  initContentDir,
  parseFrontmatter,
  parseGitHubRepoFromRemoteUrl,
  setArticleDraft,
  setFrontmatterBoolean,
  validateContentDir,
} from '../../scripts/content-lib';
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
      pubDate: '2026-12-01',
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

  test('toggles or inserts draft flag without clobbering body content', () => {
    const base = '---\ntitle: Test\npubDate: 2026-01-01\n---\n\nBody.\n';
    const drafted = setFrontmatterBoolean(base, 'draft', true);
    expect(drafted).toContain('draft: true\n---');
    expect(setFrontmatterBoolean(drafted, 'draft', false)).toContain('draft: false\n---');
  });
});

describe('content collection validation', () => {
  test('validates all real repository articles cleanly', () => {
    const target = makeTempDir('content-init-');
    const result = initContentDir({
      targetDir: target,
      sourceContentDir: join(projectRoot, 'src/content'),
      initGit: false,
    });
    expect(result.copiedBlogFiles).toBeGreaterThan(0);
    expect(result.copiedPages).toBe(1);

    const validation = validateContentDir(target);
    expect(validation.ok, JSON.stringify(validation.errors)).toBe(true);
    expect(validation.pages.map((page) => page.id)).toEqual(['about']);
  });

  test('rejects invalid schema fields, missing heroAlt, escaping heroImage, duplicate slugs, and broken internal links', () => {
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
    // Missing heroAlt & escaping image path
    writeFileSync(
      join(dir, 'blog/bad-hero.mdx'),
      [
        '---',
        'title: Bad Hero',
        'description: Short description',
        'pubDate: 2026-12-01',
        'heroImage: ../../../outside.png',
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
