import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { createFixture, projectRoot } from '../support/build-fixture';
import { listPostPaths, readHtml, rssPosts } from '../support/parse-output';

test('CONTENT_DIR injects external blog posts, co-located hero images, and about.mdx without stale fixture bleed', async () => {
  const externalDir = await mkdtemp(join(tmpdir(), 'sionrbot-external-content-'));
  const fixture = await createFixture('external-content');
  try {
    await mkdir(join(externalDir, 'blog', 'decoupled-essay'), { recursive: true });
    await mkdir(join(externalDir, 'pages'), { recursive: true });
    await cp(
      join(projectRoot, 'src/assets/og-default.png'),
      join(externalDir, 'blog', 'decoupled-essay', 'hero.png'),
    );
    await writeFile(
      join(externalDir, 'blog', 'decoupled-essay', 'index.mdx'),
      [
        '---',
        'title: "Decoupled Essay"',
        'description: "Served from an external content repository."',
        'pubDate: 2026-12-01',
        'lang: en',
        'heroImage: ./hero.png',
        'heroAlt: "External hero cover"',
        'tags: ["architecture"]',
        '---',
        '',
        'Content and code evolve independently.',
        '',
      ].join('\n'),
    );
    await writeFile(
      join(externalDir, 'pages', 'about.mdx'),
      [
        '---',
        'title: "About"',
        'description: "External about page description"',
        'lang: en',
        '---',
        '',
        'External about prose with math $E = mc^2$.',
        '',
      ].join('\n'),
    );

    // First build with default built-in fixtures to populate .astro/data-store.json,
    // then switch to external CONTENT_DIR and confirm zero stale fixture bleed or slug warnings.
    const baseline = await fixture.build();
    expect(baseline.code, `${baseline.stdout}\n${baseline.stderr}`).toBe(0);

    fixture.env.CONTENT_DIR = externalDir;
    const external = await fixture.build();
    expect(external.code, `${external.stdout}\n${external.stderr}`).toBe(0);
    expect(`${external.stdout}\n${external.stderr}`).not.toContain(
      'multiple entries with the same slug',
    );

    expect(listPostPaths((await readHtml(fixture.dist, '/articles/')).html())).toEqual([
      '/articles/decoupled-essay/',
    ]);

    const essay = await readHtml(fixture.dist, '/articles/decoupled-essay/');
    expect(essay('main h1').text()).toBe('Decoupled Essay');
    const hero = essay('article img[alt="External hero cover"]');
    expect(hero.length).toBe(1);
    expect(Number(hero.attr('width'))).toBeGreaterThan(0);

    const about = await readHtml(fixture.dist, '/about/');
    expect(about('meta[name="description"]').attr('content')).toBe(
      'External about page description',
    );
    expect(about('.prose .katex')).toHaveLength(1);

    const rss = rssPosts(await readFile(join(fixture.dist, 'rss.xml'), 'utf8'));
    expect(rss.map((item) => new URL(item.url).pathname)).toEqual(['/articles/decoupled-essay/']);
  } finally {
    await fixture.dispose();
    await rm(externalDir, { recursive: true, force: true });
  }
});
