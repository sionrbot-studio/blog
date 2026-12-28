import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vite-plus/test';
import { createFixture } from '../support/build-fixture';
import { readHtml } from '../support/parse-output';

let fixture: Awaited<ReturnType<typeof createFixture>>;

beforeAll(async () => {
  fixture = await createFixture('page-math', { posts: [] });
  await appendFile(join(fixture.root, 'src/content/pages/about.mdx'), '\n\nMath $x^2$.\n');
  await writeFile(
    join(fixture.root, 'src/pages/legacy-math.mdx'),
    '---\nlayout: ../layouts/PageLayout.astro\ntitle: Legacy math\n---\n\nMath $x^2$.\n',
  );
  await writeFile(
    join(fixture.root, 'src/pages/plain.astro'),
    '---\nimport PageLayout from \'../layouts/PageLayout.astro\';\n---\n\n<PageLayout title="Plain"><p>No equations here.</p></PageLayout>\n',
  );
  await writeFile(
    join(fixture.root, 'src/pages/zh/plain.astro'),
    '---\nimport PageLayout from \'../../layouts/PageLayout.astro\';\n---\n\n<PageLayout title="纯文本"><p>没有公式。</p></PageLayout>\n',
  );
  const result = await fixture.build();
  expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
});

afterAll(async () => fixture?.dispose());

test('About forwards math metadata while preserving translated titles', async () => {
  for (const [route, title] of [
    ['/about/', 'About'],
    ['/zh/about/', '关于'],
  ]) {
    const $ = await readHtml(fixture.dist, route);
    expect($('h1').text()).toBe(title);
    expect($('title').text()).toContain(title);
    expect($('.prose .katex')).toHaveLength(1);
    const stylesheet = $('head link[rel="stylesheet"][href*="katex"]').attr('href');
    expect(stylesheet).toBeDefined();
    expect(await readFile(join(fixture.dist, stylesheet!), 'utf8')).toContain('.katex');
  }
});

test('direct MDX layouts retain frontmatter math compatibility', async () => {
  const $ = await readHtml(fixture.dist, '/legacy-math/');
  expect($('h1').text()).toBe('Legacy math');
  expect($('.prose .katex')).toHaveLength(1);
  expect($('head link[rel="stylesheet"][href*="katex"]')).toHaveLength(1);
});

test('plain pages do not load the math stylesheet', async () => {
  for (const route of ['/plain/', '/zh/plain/']) {
    const $ = await readHtml(fixture.dist, route);
    expect($('.katex')).toHaveLength(0);
    expect($('head link[rel="stylesheet"][href*="katex"]')).toHaveLength(0);
  }
});
