import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { afterAll, beforeAll, describe, expect, test } from 'vite-plus/test';
import { createFixture } from '../support/build-fixture';
import { readHtml, rssPosts, sitemapUrls } from '../support/parse-output';

describe('deployment base /sionrbot-blog', () => {
  const base = '/sionrbot-blog';
  let fixture: Awaited<ReturnType<typeof createFixture>>;
  const origin = 'https://fixture.example';
  beforeAll(async () => {
    fixture = await createFixture('base-path', {
      posts: [
        { id: 'sample', title: 'Sample', pubDate: '2025-01-01', tags: ['writing', '开源'] },
        { id: 'hidden', title: 'Hidden', pubDate: '2025-01-02', tags: ['private'], draft: true },
      ],
    });
    fixture.env.SITE_URL = `${origin}${base}/`;
    const result = await fixture.build();
    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
  });
  afterAll(async () => fixture?.dispose());

  const routes = ['/', '/articles/', '/articles/sample/', '/articles/tag/writing/', '/about/'];

  test('bilingual navigation and article links retain the deployment prefix', async () => {
    for (const prefix of ['', '/zh']) {
      for (const route of routes) {
        const $ = await readHtml(fixture.dist, `${prefix}${route}`);
        const page = `${base}${prefix}${route}`;
        expect($('html').attr('lang'), page).toBe(prefix ? 'zh-Hans' : 'en');
        expect($('body > header > nav a').first().attr('href')?.replace(/\/$/, ''), page).toBe(
          `${base}${prefix}/articles`,
        );
        if (route.startsWith('/articles/'))
          expect($('body > header > nav a').first().attr('aria-current'), page).toBe('page');
        expect($('a[hreflang="en"]').attr('href'), page).toBe(`${base}${route}`);
        expect($('a[hreflang="zh-Hans"]').attr('href'), page).toBe(`${base}/zh${route}`);
      }
      const $ = await readHtml(fixture.dist, `${prefix}/articles/`);
      expect($('main h2 a').first().attr('href')).toBe(`${base}${prefix}/articles/sample/`);
    }
    for (const route of ['/404.html', '/zh/404/']) {
      const $ = await readHtml(fixture.dist, route);
      expect($('a[hreflang="en"]').attr('href'), route).toBe(`${base}/404.html`);
      expect($('a[hreflang="zh-Hans"]').attr('href'), route).toBe(`${base}/zh/404/`);
    }
  });

  test('page resources and discovery links stay under the deployment prefix', async () => {
    for (const prefix of ['', '/zh']) {
      for (const route of routes) {
        const $ = await readHtml(fixture.dist, `${prefix}${route}`);
        const page = `${base}${prefix}${route}`;
        const rssFeed = $('head link[rel="alternate"][type="application/rss+xml"]');
        expect(rssFeed, page).toHaveLength(1);
        expect(rssFeed.attr('href'), page).toBe(`${base}/rss.xml`);
        expect($('link[rel="sitemap"]').attr('href'), page).toBe(`${base}/sitemap-index.xml`);
        for (const element of $('a[href], link[href], script[src], img[src]').toArray()) {
          const href = $(element).attr('href') ?? $(element).attr('src')!;
          if (href.startsWith('/') && !href.startsWith('//')) {
            expect(href.startsWith(`${base}/`), `${page}: ${href}`).toBe(true);
          }
        }
      }
    }
  });

  test('canonical, alternate and structured-data URLs connect to the deployment prefix', async () => {
    // SEO owns the full page-policy matrix; these two cases check prefix composition.
    for (const [route, canonical] of [
      ['/articles/sample/', '/articles/sample/'],
      ['/about/', '/about/'],
    ]) {
      const $ = await readHtml(fixture.dist, `/zh${route}`);
      expect($('link[rel="canonical"]').attr('href'), route).toBe(`${origin}${base}${canonical}`);
      expect($('link[hreflang="zh-Hans"]').attr('href'), route).toBe(`${origin}${base}/zh${route}`);
      const schema = JSON.parse($('script[type="application/ld+json"]').text());
      expect(schema[0].url, route).toBe(`${origin}${base}/`);
    }
  });

  test('sitemap, RSS and robots connect published content to the deployment prefix', async () => {
    const urls = await sitemapUrls(fixture.dist, base);
    expect(urls).toContain(`${origin}${base}/articles/sample/`);
    expect(urls).toContain(`${origin}${base}/about/`);
    expect(urls).not.toContain(`${origin}${base}/zh/about/`);
    const rss = await readFile(join(fixture.dist, 'rss.xml'), 'utf8');
    expect(rssPosts(rss).map((post) => post.url)).toEqual([`${origin}${base}/articles/sample/`]);
    expect(load(rss, { xml: true })('channel > link').text()).toBe(`${origin}${base}/`);
    expect(await readFile(join(fixture.dist, 'robots.txt'), 'utf8')).toContain(
      `Sitemap: ${origin}${base}/sitemap-index.xml`,
    );
  });
});
