import { describe, test } from '@e2e-dev/web';
import type { Browser } from '@e2e-dev/web';
import { expect } from 'e2e';
import {
  defaultChinesePost,
  defaultE2EPosts,
  defaultEnglishPost,
} from '../../../fixtures/e2e-default.ts';
import { waitForFonts } from '../../../support/e2e-dom.ts';

interface MeasureMetrics {
  width: number;
  lang: string;
  uiLang: string;
  dateLang: string | null;
  footerLang: string | null;
  longestLine: number;
  fits: boolean;
  localScroll: boolean;
}

async function measureArticle(browser: Browser): Promise<MeasureMetrics> {
  await waitForFonts(browser);
  return browser.evaluate(() => {
    const article = document.querySelector('article')!;
    const body = article.querySelector<HTMLElement>('[data-post-content]')!;
    const rect = body.getBoundingClientRect();
    const paragraph = body.querySelector('p')!;
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    const lines = new Map<number, number>();
    let node;
    while ((node = walker.nextNode())) {
      for (let offset = 0; offset < node.textContent!.length; offset++) {
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        const r = range.getBoundingClientRect();
        const top = Math.round(r.top);
        if (r.width > 0) lines.set(top, (lines.get(top) ?? 0) + 1);
      }
    }
    return {
      width: rect.width,
      lang: body.lang,
      uiLang: document.documentElement.lang,
      dateLang: article.querySelector('header > p')!.getAttribute('lang'),
      footerLang: article.querySelector('footer')!.getAttribute('lang'),
      longestLine: Math.max(...lines.values()),
      fits: rect.left >= 0 && rect.right <= innerWidth && body.scrollWidth <= rect.width + 1,
      localScroll: [...body.querySelectorAll('.table-scroll, pre')].every((element) => {
        const r = element.getBoundingClientRect();
        return (
          r.left >= rect.left &&
          r.right <= rect.right + 1 &&
          getComputedStyle(element).overflowX === 'auto'
        );
      }),
    };
  });
}

describe('reading width', { tags: ['reading-width'] }, () => {
  const posts = defaultE2EPosts.map((post) => ({
    id: post.id,
    lang: post.lang ?? 'en',
  }));
  const reflowPosts = [{ id: defaultChinesePost.id }, { id: defaultEnglishPost.id }] as const;

  describe('desktop measure', { tags: ['desktop-only'] }, () => {
    test.each(posts)(
      'keeps $id reading measure identical across UI locales and within line-length limits at 1280px',
      async ({ id, lang }, { app, browser }) => {
        await browser.setViewport({ width: 1280, height: 900 });
        await app.open(`/articles/${id}/`);
        const en = await measureArticle(browser);
        await app.open(`/zh/articles/${id}/`);
        const zh = await measureArticle(browser);

        for (const [uiLang, result] of [
          ['en', en],
          ['zh-Hans', zh],
        ] as const) {
          expect(result.lang).toBe(lang);
          expect(result.uiLang).toBe(uiLang);
          expect(result.dateLang).toBe(uiLang);
          expect(result.footerLang).toBe(uiLang);
          expect(result.fits).toBe(true);
          expect(result.localScroll).toBe(true);
          expect(result.longestLine).toBeLessThanOrEqual(lang === 'zh-Hans' ? 40 : 80);
          expect(result.width).toBeGreaterThan(500);
        }
        expect(Math.abs(en.width - zh.width)).toBeLessThanOrEqual(1);
      },
    );

    test.each(posts)(
      'keeps $id reading measure identical across UI locales at 768px',
      async ({ id, lang }, { app, browser }) => {
        await browser.setViewport({ width: 768, height: 900 });
        await app.open(`/articles/${id}/`);
        const en = await measureArticle(browser);
        await app.open(`/zh/articles/${id}/`);
        const zh = await measureArticle(browser);

        for (const [uiLang, result] of [
          ['en', en],
          ['zh-Hans', zh],
        ] as const) {
          expect(result.lang).toBe(lang);
          expect(result.uiLang).toBe(uiLang);
          expect(result.dateLang).toBe(uiLang);
          expect(result.footerLang).toBe(uiLang);
          expect(result.fits).toBe(true);
          expect(result.localScroll).toBe(true);
        }
        expect(Math.abs(en.width - zh.width)).toBeLessThanOrEqual(1);
      },
    );
  });

  describe('narrow measure', { tags: ['narrow-only'] }, () => {
    test.each(posts)(
      'fits $id reading measure across UI locales at 360px',
      async ({ id, lang }, { app, browser }) => {
        await browser.setViewport({ width: 360, height: 900 });
        await app.open(`/articles/${id}/`);
        const en = await measureArticle(browser);
        await app.open(`/zh/articles/${id}/`);
        const zh = await measureArticle(browser);

        for (const [uiLang, result] of [
          ['en', en],
          ['zh-Hans', zh],
        ] as const) {
          expect(result.lang).toBe(lang);
          expect(result.uiLang).toBe(uiLang);
          expect(result.dateLang).toBe(uiLang);
          expect(result.footerLang).toBe(uiLang);
          expect(result.fits).toBe(true);
          expect(result.localScroll).toBe(true);
        }
        expect(Math.abs(en.width - zh.width)).toBeLessThanOrEqual(1);
      },
    );
  });

  test.each(reflowPosts)(
    'reflows $id body text without horizontal overflow at 200% root font size',
    async ({ id }, { app, browser }) => {
      await app.open(`/articles/${id}/`);

      await browser.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
        return true;
      });

      await expect
        .poll(() =>
          browser.evaluate(async () => {
            await document.fonts.ready;
            const body = document.querySelector<HTMLElement>('[data-post-content]')!;
            const r = body.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth && body.scrollWidth <= r.width + 1;
          }),
        )
        .toBe(true);
    },
  );

  test(
    'falls back to a readable Chinese measure when CSS ic units are unsupported',
    { tags: ['desktop-or-webkit'] },
    async ({ app, browser }) => {
      await browser.setViewport({ width: 1280, height: 900 });
      await app.open(`/articles/${defaultChinesePost.id}/`);
      await waitForFonts(browser);

      const fallback = await browser.evaluate(() => {
        // Simulate a browser discarding the unsupported ic enhancement.
        let removed = 0;
        for (const sheet of document.styleSheets) {
          for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
            const rule = sheet.cssRules[i]!;
            if (rule instanceof CSSSupportsRule && rule.conditionText.includes('1ic')) {
              sheet.deleteRule(i);
              removed++;
            }
          }
        }
        return {
          width: document.querySelector('[data-post-content]')!.getBoundingClientRect().width,
          removed,
        };
      });

      expect(fallback.removed).toBeGreaterThan(0);
      expect(fallback.width).toBeGreaterThan(500);
      expect(fallback.width).toBeLessThan(760);
    },
  );
});
