import { describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { defaultChinesePost, defaultEnglishPost } from '../../../fixtures/e2e-default.ts';
import { waitForFonts } from '../../../support/e2e-dom.ts';
import { openLanguageMenu, type UILocale } from '../../../support/e2e-ui.ts';
import type { Browser } from '@e2e-dev/web';

interface ListLayoutMetrics {
  left: number;
  right: number;
  count: number;
  fits: boolean;
  navBelowTools: boolean;
  readable: boolean;
}

async function measureListLayout(browser: Browser): Promise<ListLayoutMetrics> {
  await waitForFonts(browser);
  return browser.evaluate(() => {
    const header = document.querySelector('body > header')!;
    const nav = header.querySelector(':scope > nav')!.getBoundingClientRect();
    const tools = header.querySelector(':scope > div')!.getBoundingClientRect();
    const rows = [...document.querySelectorAll('main ol > li')];
    const list = document.querySelector('main ol')!.getBoundingClientRect();
    return {
      left: list.left,
      right: list.right,
      count: rows.length,
      fits: [...header.querySelectorAll('a, button, summary'), ...rows].every((node) => {
        const r = node.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth + 1;
      }),
      navBelowTools: nav.top >= tools.bottom,
      readable: rows.every((row) => {
        const title = row.querySelector('h2')!.getBoundingClientRect();
        const date = row.querySelector('p')!.getBoundingClientRect();
        return (
          title.width >= Math.min(300, innerWidth - 32) &&
          title.top >= date.bottom &&
          row.scrollWidth <= row.getBoundingClientRect().width + 1 &&
          Math.abs(title.left - date.left) <= 1 &&
          Math.abs(title.right - date.right) <= 1
        );
      }),
    };
  });
}

describe('responsive layout', { tags: ['layout'] }, () => {
  const locales = [
    { name: 'en', prefix: '', uiLocale: 'en' as UILocale },
    { name: 'zh', prefix: '/zh', uiLocale: 'zh-Hans' as UILocale },
  ] as const;

  const desktopCases = locales.flatMap((locale) =>
    [768, 1023, 1024, 1280].map((width) => ({ ...locale, width })),
  );

  const narrowCases = locales.flatMap((locale) =>
    [360, 390].map((width) => ({ ...locale, width })),
  );

  const firstScreenCases = locales.flatMap((locale) =>
    [defaultChinesePost, defaultEnglishPost].map((post) => ({
      ...locale,
      slug: post.id,
    })),
  );

  describe('desktop breakpoints', { tags: ['desktop-only'] }, () => {
    test.each(desktopCases)(
      'keeps home and article lists stacked and aligned at $width px ($name)',
      async ({ prefix, width }, { app, browser }) => {
        await browser.setViewport({ width, height: 800 });
        await app.open(`${prefix}/`);
        const home = await measureListLayout(browser);
        await app.open(`${prefix}/articles/`);
        const articles = await measureListLayout(browser);

        expect(home.count).toBeGreaterThan(0);
        expect(home.fits).toBe(true);
        expect(home.readable).toBe(true);
        expect(articles.count).toBeGreaterThan(0);
        expect(articles.fits).toBe(true);
        expect(articles.readable).toBe(true);
        expect(Math.abs(home.left - articles.left)).toBeLessThanOrEqual(1);
        expect(Math.abs(home.right - articles.right)).toBeLessThanOrEqual(1);
      },
    );
  });

  describe('narrow breakpoints', { tags: ['narrow-only'] }, () => {
    test.each(narrowCases)(
      'keeps lists stacked with nav below header tools at $width px ($name)',
      async ({ prefix, width }, { app, browser }) => {
        await browser.setViewport({ width, height: 800 });
        await app.open(`${prefix}/`);
        const home = await measureListLayout(browser);
        await app.open(`${prefix}/articles/`);
        const articles = await measureListLayout(browser);

        expect(home.count).toBeGreaterThan(0);
        expect(home.fits).toBe(true);
        expect(home.readable).toBe(true);
        expect(home.navBelowTools).toBe(true);
        expect(articles.count).toBeGreaterThan(0);
        expect(articles.fits).toBe(true);
        expect(articles.readable).toBe(true);
        expect(articles.navBelowTools).toBe(true);
        expect(Math.abs(home.left - articles.left)).toBeLessThanOrEqual(1);
        expect(Math.abs(home.right - articles.right)).toBeLessThanOrEqual(1);
      },
    );

    test.each(locales)(
      'keeps header controls within the 360px viewport at 200% root font size ($name)',
      async ({ prefix, uiLocale }, { app, browser, screen }) => {
        await browser.setViewport({ width: 360, height: 800 });
        await app.open(`${prefix}/`);
        await browser.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
          return true;
        });

        await openLanguageMenu(browser, screen, uiLocale);

        await expect
          .poll(() =>
            browser.evaluate(() => {
              const header = document.querySelector('body > header')!;
              const brand = header.querySelector(':scope > a')!.getBoundingClientRect();
              return (
                brand.height < 240 &&
                [...header.querySelectorAll('a, button, summary')].every((node) => {
                  const r = node.getBoundingClientRect();
                  return r.left >= 0 && r.right <= innerWidth + 1;
                })
              );
            }),
          )
          .toBe(true);
      },
    );
  });

  test.each(firstScreenCases)(
    'leaves first-screen reading room for $slug ($name)',
    async ({ prefix, slug }, { app, browser }) => {
      await app.open(`${prefix}/articles/${slug}/`);
      await waitForFonts(browser);

      await expect
        .poll(() =>
          browser.evaluate(() => {
            const article = document.querySelector('article')!;
            const body = article.querySelector('[data-post-content]')!.getBoundingClientRect();
            const heading = article.querySelector('h1')!.getBoundingClientRect();
            const description = article.querySelector('header > p:last-child')!;
            return {
              startsOnScreen: body.top < innerHeight * 0.75,
              fits: heading.left >= 0 && heading.right <= innerWidth,
              descriptionFits: description.scrollWidth <= article.clientWidth,
              separated: body.top > heading.bottom,
            };
          }),
        )
        .toEqual({
          startsOnScreen: true,
          fits: true,
          descriptionFits: true,
          separated: true,
        });
    },
  );
});
