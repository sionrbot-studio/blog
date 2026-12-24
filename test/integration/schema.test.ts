import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { createFixture } from '../support/build-fixture';
import { listPostPaths, readHtml } from '../support/parse-output';

test('SCHEMA-01: invalid frontmatter fails astro build with post ID and field diagnostics', async () => {
  const fixture = await createFixture('schema-invalid-hero-alt', { posts: [] });
  try {
    await writeFile(
      join(fixture.root, 'src/content/blog/missing-hero-alt.md'),
      [
        '---',
        'title: Schema control',
        'description: Hero image without alt text must fail build.',
        'pubDate: 2026-01-01',
        'heroImage: ../../assets/og-default.png',
        '---',
        '',
        'Schema control body.',
        '',
      ].join('\n'),
    );
    const result = await fixture.build();
    const diagnostics = `${result.stdout}\n${result.stderr}`;
    expect(result.code, diagnostics).not.toBe(0);
    expect(result.code, diagnostics).not.toBeNull();
    expect(diagnostics).toContain('missing-hero-alt');
    expect(diagnostics).toContain('heroAlt');
  } finally {
    await fixture.dispose();
  }
});

test('SCHEMA-02: valid build resolves omitted defaults and Astro image dimensions together', async () => {
  const fixture = await createFixture('schema-valid-combined', { posts: [] });
  try {
    await writeFile(
      join(fixture.root, 'src/content/blog/defaults.md'),
      [
        '---',
        'title: Default fields',
        'description: Optional fields are omitted.',
        'pubDate: 2026-01-01',
        '---',
        '',
        'A published article without tags.',
        '',
      ].join('\n'),
    );
    await writeFile(
      join(fixture.root, 'src/content/blog/hero.md'),
      [
        '---',
        'title: Hero article',
        'description: Article with a valid hero image and alt text.',
        'pubDate: 2026-01-02',
        'heroImage: ../../assets/og-default.png',
        'heroAlt: Schema fixture image',
        '---',
        '',
        'An article with a hero image.',
        '',
      ].join('\n'),
    );
    await writeFile(
      join(fixture.root, 'src/pages/schema-defaults.astro'),
      `---
import { getCollection } from 'astro:content';
const post = (await getCollection('blog')).find((entry) => entry.id === 'defaults');
if (!post) throw new Error('Expected defaults blog entry');
---
<pre id="schema-defaults">{JSON.stringify({ tags: post.data.tags, draft: post.data.draft, lang: post.data.lang })}</pre>
`,
    );

    const result = await fixture.build();
    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);

    const defaults = await readHtml(fixture.dist, '/schema-defaults/');
    expect(JSON.parse(defaults('#schema-defaults').text())).toEqual({
      tags: [],
      draft: false,
      lang: 'en',
    });

    expect(listPostPaths((await readHtml(fixture.dist, '/articles/')).html())).toEqual([
      '/articles/hero/',
      '/articles/defaults/',
    ]);

    const defaultsPage = await readHtml(fixture.dist, '/articles/defaults/');
    expect(defaultsPage('main h1').text()).toBe('Default fields');
    expect(defaultsPage('article a[href^="/articles/tag/"]').length).toBe(0);

    const heroPage = await readHtml(fixture.dist, '/articles/hero/');
    expect(heroPage('main h1').text()).toBe('Hero article');
    const hero = heroPage('article img[alt="Schema fixture image"]');
    expect(hero.length).toBe(1);
    expect(Number(hero.attr('width'))).toBeGreaterThan(0);
    expect(Number(hero.attr('height'))).toBeGreaterThan(0);
  } finally {
    await fixture.dispose();
  }
});
