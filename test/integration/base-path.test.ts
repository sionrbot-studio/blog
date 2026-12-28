import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { load } from 'cheerio';
import { afterAll, beforeAll, describe, expect, test } from 'vite-plus/test';
import { createFixture } from '../support/build-fixture';
import { readHtml, rssPosts, sitemapUrls } from '../support/parse-output';

describe.each(['', '/sionrbot-blog', '/blog'])('deployment base %s', (base) => {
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
      expect($('meta[property="og:url"]'), route).toHaveLength(0);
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
            expect(href.slice(base.length), `${page}: ${href}`).not.toMatch(/^\/(?:zh\/)?blog\//);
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
  test('removed legacy article and tag addresses return 404 without redirects', async () => {
    const urls = await sitemapUrls(fixture.dist, base);
    const process = fixture.startProcess(
      ['preview', '--host', '127.0.0.1', '--port', '0'],
      'preview.log',
    );
    try {
      const deadline = Date.now() + 30_000;
      let serverUrl: string | undefined;
      while (Date.now() < deadline) {
        if (process.closed) {
          await process.result;
          throw new Error(`Preview exited before ready: ${process.stdout}\n${process.stderr}`);
        }
        const candidate = process.stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (candidate) {
          try {
            const response = await fetch(`${candidate}${base}/`, {
              signal: AbortSignal.timeout(2_000),
            });
            if (response.ok) {
              serverUrl = candidate;
              break;
            }
          } catch {
            // The announced port may not yet accept requests.
          }
        }
        await delay(100);
      }
      if (!serverUrl) throw new Error(`Preview not ready; see ${fixture.reportDir}`);
      for (const prefix of ['', '/zh']) {
        for (const suffix of ['sample/', 'tag/writing/', 'tag/开源/']) {
          const legacy = `${prefix}/blog/${suffix}`;
          await expect(access(join(fixture.dist, legacy, 'index.html'))).rejects.toMatchObject({
            code: 'ENOENT',
          });
          const response = await fetch(`${serverUrl}${base}${legacy}`, {
            redirect: 'manual',
            signal: AbortSignal.timeout(10_000),
          });
          expect(response.status).toBe(404);
          expect(response.headers.get('location')).toBeNull();
          expect(response.headers.get('refresh')).toBeNull();
          expect(load(await response.text())('meta[http-equiv="refresh"]')).toHaveLength(0);
          const current = await fetch(`${serverUrl}${base}${prefix}/articles/${suffix}`, {
            redirect: 'manual',
            signal: AbortSignal.timeout(10_000),
          });
          expect(current.status).toBe(200);
          expect(current.headers.get('location')).toBeNull();
          expect(urls).not.toContain(`${origin}${base}${legacy}`);
          expect(urls).not.toContain(`${origin}${base}${encodeURI(legacy)}`);
        }
        for (const route of [
          'blog/hidden/',
          'blog/tag/private/',
          'articles/hidden/',
          'articles/tag/private/',
        ]) {
          await expect(
            access(join(fixture.dist, `${prefix}/${route}index.html`)),
          ).rejects.toMatchObject({ code: 'ENOENT' });
        }
      }
      expect(
        urls.every((url) => !/^\/(?:zh\/)?blog\//.test(new URL(url).pathname.slice(base.length))),
      ).toBe(true);
    } finally {
      await process.stop();
    }
  });
});
