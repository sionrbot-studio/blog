import { beforeEach, describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import {
  defaultChinesePost,
  defaultChineseSearchDateZh,
  defaultChineseSearchTerm,
  defaultEnglishPost,
  defaultEnglishSearchTerm,
} from '../../../fixtures/e2e-default.ts';
import { waitForFonts } from '../../../support/e2e-dom.ts';
import {
  languageMenu,
  mockSearchIndex,
  openLanguageMenu,
  openSearch,
  searchButton,
  searchCopy,
  searchDialog,
  searchInput,
  searchResults,
  themeToggle,
} from '../../../support/e2e-ui.ts';

const controlledIndexScript = `export async function options() {}
export async function search(query) {
  if (query === 'slow') {
    document.documentElement.dataset.slowStarted = 'true';
    await new Promise(resolve => document.addEventListener('finish-slow', resolve, { once: true }));
    document.documentElement.dataset.slowComplete = 'true';
  }
  return { results: Array.from({ length: query === 'paged' ? 25 : query === 'many' ? 12 : 1 }, (_, i) => ({
    data: async () => {
      if (query === 'paged' && i >= 20 && !document.documentElement.dataset.pagedReleased) {
        document.documentElement.dataset.pagedStarted = 'true';
        await new Promise(resolve => document.addEventListener('finish-paged', resolve, { once: true }));
        document.documentElement.dataset.pagedComplete = 'true';
      }
      return {
        excerpt: '<mark>matched</mark><img src=x onerror="window.searchInjected=true">',
        meta: {
          title: query + ' ' + i,
          description: '',
          slug: 'result-' + i,
          lang: 'en',
          pubDate: '2026-10-13',
          tags: '["AI"]',
        },
      };
    },
  })) };
}`;

describe('search', { tags: ['search'] }, () => {
  describe('real index', () => {
    test('starts with an empty collapsed results area when opened', async ({
      agent,
      app,
      browser,
      screen,
    }) => {
      await app.open('/');

      await agent.act('Open Search');

      const input = searchInput(screen, 'en');
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('');
      await expect(input).toHaveAttribute('placeholder', searchCopy.en.placeholder);
      await expect(screen.getByRole('status')).toHaveText('');
      await expect
        .poll(() =>
          browser.evaluate(
            () => document.querySelector('[data-search-scroll]')!.getBoundingClientRect().height,
          ),
        )
        .toBe(0);
    });

    test('finds a Chinese original once in English UI with an English article link', async ({
      agent,
      app,
      screen,
    }) => {
      await app.open('/');

      await agent.act('Open Search and search for {query}', {
        params: { query: defaultChineseSearchTerm },
      });

      const link = searchDialog(screen, 'en').getByRole('link', defaultChinesePost.title);
      await expect(screen.getByRole('status')).toHaveText('Results: 1');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('href', `/articles/${defaultChinesePost.id}/`);
    });

    test('finds a Chinese original in Chinese UI with a Chinese article link', async ({
      agent,
      app,
      screen,
    }) => {
      await app.open('/zh/');

      await agent.act('Open Search and search for {query}', {
        params: { query: defaultChineseSearchTerm },
      });

      const link = searchDialog(screen, 'zh-Hans').getByRole('link', defaultChinesePost.title);
      await expect(screen.getByRole('status')).toHaveText('找到 1 篇文章');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('href', `/zh/articles/${defaultChinesePost.id}/`);
    });

    test('finds an English original while browsing in Chinese UI', async ({
      agent,
      app,
      screen,
    }) => {
      await app.open('/zh/');

      await agent.act('Open Search and search for {query}', {
        params: { query: defaultEnglishSearchTerm },
      });

      const link = searchDialog(screen, 'zh-Hans').getByRole('link', defaultEnglishPost.title);
      await expect(link).toHaveAttribute('href', `/zh/articles/${defaultEnglishPost.id}/`);
    });

    test('navigates to a matching article with ArrowDown and Enter', async ({
      app,
      browser,
      screen,
    }) => {
      await app.open('/zh/');
      await openSearch(screen, 'zh-Hans');
      const input = searchInput(screen, 'zh-Hans');
      const link = searchDialog(screen, 'zh-Hans').getByRole('link', defaultChinesePost.title);
      await input.fill(defaultChineseSearchTerm);
      await link.waitFor();

      await input.press('ArrowDown');
      await link.press('Enter');

      await expect(browser).toHaveURL(`/zh/articles/${defaultChinesePost.id}/`);
      await expect(
        screen.getByRole('heading', defaultChinesePost.title, { level: 1 }),
      ).toBeVisible();
    });

    test('shows an empty-state message when no articles match', async ({ agent, app, screen }) => {
      await app.open('/zh/');

      await agent.act('Open Search and search for {query}', {
        params: { query: 'zzzxxyyqqnomatch' },
      });

      await expect(screen.getByRole('status')).toHaveText(searchCopy['zh-Hans'].empty);
      await expect(searchResults(screen, 'zh-Hans')).toHaveCount(0);
    });

    test('treats a whitespace-only query as empty', async ({ app, browser, screen }) => {
      await app.open('/');
      await openSearch(screen, 'en');
      const input = searchInput(screen, 'en');
      await input.fill(defaultEnglishSearchTerm);
      await searchDialog(screen, 'en').getByRole('link', defaultEnglishPost.title).waitFor();

      await input.fill('   ');

      await expect(screen.getByRole('status')).toHaveText('');
      await expect(searchResults(screen, 'en')).toHaveCount(0);
      await expect
        .poll(() =>
          browser.evaluate(
            () => document.querySelector('[data-search-scroll]')!.getBoundingClientRect().height,
          ),
        )
        .toBe(0);
    });

    test('clears results, hides Clear, and keeps input focused when clicking Clear', async ({
      agent,
      app,
      browser,
      screen,
    }) => {
      await app.open('/zh/');
      await openSearch(screen, 'zh-Hans');
      const input = searchInput(screen, 'zh-Hans');
      await input.fill('zzzxxyyqqnomatch');
      await screen.getByRole('status').filter({ hasText: searchCopy['zh-Hans'].empty }).waitFor();

      await agent.act('Clear the search query using the clear button');

      await expect(searchDialog(screen, 'zh-Hans')).toBeVisible();
      await expect(input).toHaveValue('');
      await expect(input).toBeFocused();
      await expect(screen.getByRole('status')).toHaveText('');
      await expect(screen.getByRole('button', searchCopy['zh-Hans'].clear)).toBeHidden();
      await expect(searchResults(screen, 'zh-Hans')).toHaveCount(0);
      await expect
        .poll(() =>
          browser.evaluate(
            () => document.querySelector('[data-search-scroll]')!.getBoundingClientRect().height,
          ),
        )
        .toBe(0);
    });

    test('renders highlighted excerpts, localized date, and fitted dialog in dark mode', async ({
      agent,
      app,
      browser,
      screen,
    }) => {
      await app.open('/zh/');
      await themeToggle(screen, 'zh-Hans').tap();
      await browser.locator('html.dark').waitFor();

      await agent.act('Open Search and search for {query}', {
        params: { query: defaultChineseSearchTerm },
      });

      await expect(screen.getByRole('status')).toHaveText('找到 1 篇文章');
      await expect(browser.locator('[data-search-results] time')).toHaveText(
        defaultChineseSearchDateZh,
      );
      await expect
        .poll(() =>
          browser.evaluate(() =>
            Array.from(
              document.querySelectorAll('[data-search-results] mark'),
              (mark) => mark.textContent,
            ).join(''),
          ),
        )
        .toContain(defaultChineseSearchTerm);
      await expect
        .poll(() =>
          browser.evaluate(async () => {
            await document.fonts.ready;
            const dialog = document
              .querySelector<HTMLDialogElement>('[data-search-dialog]')!
              .getBoundingClientRect();
            return (
              document.documentElement.scrollWidth <= window.innerWidth &&
              dialog.left >= 0 &&
              dialog.right <= window.innerWidth &&
              dialog.top >= 0 &&
              dialog.bottom <= window.innerHeight
            );
          }),
        )
        .toBe(true);
    });
  });

  describe('controlled index', () => {
    beforeEach(async ({ app, browser, screen }) => {
      await mockSearchIndex(browser, controlledIndexScript);
      await app.open('/');
      await openSearch(screen, 'en');
    });

    test('appends the next batch and hides Show more when all results are loaded', async ({
      agent,
      screen,
    }) => {
      const more = screen.getByRole('button', searchCopy.en.more);
      await searchInput(screen, 'en').fill('many');
      await more.waitFor();

      await agent.act('Show more search results');

      await expect(screen.getByRole('status')).toHaveText('Results: 12');
      await expect(searchResults(screen, 'en')).toHaveCount(12);
      await expect(more).toBeHidden();
    });

    test('preserves loaded batches and ignores an interrupted pagination batch after reopening', async ({
      browser,
      screen,
    }) => {
      const more = screen.getByRole('button', searchCopy.en.more);
      await searchInput(screen, 'en').fill('paged');
      await more.waitFor();
      await more.tap();
      await searchDialog(screen, 'en').getByRole('link', 'paged 19').waitFor();
      await more.tap();
      await browser.locator('html[data-paged-started="true"]').waitFor();
      await screen.getByRole('button', searchCopy.en.close).tap();
      await openSearch(screen, 'en');
      await more.waitFor();

      await browser.evaluate(() => {
        document.documentElement.dataset.pagedReleased = 'true';
        return document.dispatchEvent(new Event('finish-paged'));
      });
      await browser.locator('html[data-paged-complete="true"]').waitFor();

      await expect(searchResults(screen, 'en')).toHaveCount(20);
      await expect(more).toBeEnabled();
    });

    test('loads the remaining batch when clicking Show more after an interrupted pagination', async ({
      browser,
      screen,
    }) => {
      const more = screen.getByRole('button', searchCopy.en.more);
      await searchInput(screen, 'en').fill('paged');
      await more.waitFor();
      await more.tap();
      await searchDialog(screen, 'en').getByRole('link', 'paged 19').waitFor();
      await more.tap();
      await browser.locator('html[data-paged-started="true"]').waitFor();
      await screen.getByRole('button', searchCopy.en.close).tap();
      await openSearch(screen, 'en');
      await browser.evaluate(() => {
        document.documentElement.dataset.pagedReleased = 'true';
        return document.dispatchEvent(new Event('finish-paged'));
      });
      await browser.locator('html[data-paged-complete="true"]').waitFor();

      await more.tap();

      await expect(searchResults(screen, 'en')).toHaveCount(25);
      await expect(more).toBeHidden();
    });

    test('hides pagination immediately when the query changes', async ({ browser, screen }) => {
      await searchInput(screen, 'en').fill('many');
      await screen.getByRole('button', searchCopy.en.more).waitFor();

      const oldPaginationHidden = await browser.evaluate(() => {
        const input = document.querySelector<HTMLInputElement>('#search-query')!;
        input.value = 'latest';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return document.querySelector<HTMLButtonElement>('[data-search-more]')!.hidden;
      });

      expect(oldPaginationHidden).toBe(true);
    });

    test('sanitizes excerpt HTML while preserving highlight marks', async ({ browser, screen }) => {
      const more = screen.getByRole('button', searchCopy.en.more);
      await searchInput(screen, 'en').fill('many');
      await more.waitFor();

      await more.tap();

      await expect(searchResults(screen, 'en')).toHaveCount(12);
      await expect(browser.locator('[data-search-results] img')).toHaveCount(0);
      await expect(browser.locator('[data-search-results] mark')).toHaveCount(12);
      expect(await browser.evaluate(() => 'searchInjected' in window)).toBe(false);
    });

    test('discards a slow query result after a newer query completes', async ({
      browser,
      screen,
    }) => {
      const input = searchInput(screen, 'en');
      const dialog = searchDialog(screen, 'en');
      await input.fill('slow');
      await input.press('Enter');
      await browser.locator('html[data-slow-started="true"]').waitFor();
      await input.fill('latest');
      await input.press('Enter');
      await dialog.getByRole('link', 'latest 0').waitFor();

      await browser.evaluate(() => document.dispatchEvent(new Event('finish-slow')));
      await browser.locator('html[data-slow-complete="true"]').waitFor();

      await expect(searchResults(screen, 'en')).toHaveCount(1);
      await expect(dialog.getByRole('link', 'latest 0')).toBeVisible();
      await expect(dialog.getByRole('link', 'slow 0')).toHaveCount(0);
    });

    test('moves focus down and up through search results with arrow keys', async ({ screen }) => {
      const input = searchInput(screen, 'en');
      const dialog = searchDialog(screen, 'en');
      const first = dialog.getByRole('link', 'many 0');
      const second = dialog.getByRole('link', 'many 1');
      await input.fill('many');
      await first.waitFor();

      await input.press('ArrowDown');
      await first.press('ArrowDown');
      await second.press('ArrowUp');

      await expect(first).toBeFocused();
    });

    test('returns focus to the search input when pressing ArrowUp on the first result', async ({
      screen,
    }) => {
      const input = searchInput(screen, 'en');
      const first = searchDialog(screen, 'en').getByRole('link', 'many 0');
      await input.fill('many');
      await first.waitFor();
      await input.press('ArrowDown');

      await first.press('ArrowUp');

      await expect(input).toBeFocused();
    });

    test('wraps focus to the last visible result when pressing ArrowUp in the search input', async ({
      screen,
    }) => {
      const input = searchInput(screen, 'en');
      const last = searchDialog(screen, 'en').getByRole('link', 'many 9');
      await input.fill('many');
      await last.waitFor();

      await input.press('ArrowUp');

      await expect(last).toBeFocused();
    });

    test('ignores arrow navigation and dialog cancel during IME composition until compositionend', async ({
      browser,
      screen,
    }) => {
      const input = searchInput(screen, 'en');
      await input.fill('many');
      await searchDialog(screen, 'en').getByRole('link', 'many 0').waitFor();
      await input.focus();

      const composition = await browser.evaluate(() => {
        const dialog = document.querySelector<HTMLDialogElement>('[data-search-dialog]')!;
        const field = document.querySelector<HTMLInputElement>('#search-query')!;
        field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        field.value = '中文';
        field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
        const arrow = new KeyboardEvent('keydown', {
          key: 'ArrowDown',
          isComposing: true,
          bubbles: true,
          cancelable: true,
        });
        const enter = new KeyboardEvent('keydown', {
          key: 'Enter',
          isComposing: true,
          bubbles: true,
          cancelable: true,
        });
        const escapeKey = new KeyboardEvent('keydown', {
          key: 'Escape',
          isComposing: true,
          bubbles: true,
          cancelable: true,
        });
        const cancel = new Event('cancel', { cancelable: true });
        field.dispatchEvent(arrow);
        field.dispatchEvent(enter);
        field.dispatchEvent(escapeKey);
        dialog.dispatchEvent(cancel);
        return {
          focused: document.activeElement === field,
          arrowPrevented: arrow.defaultPrevented,
          enterPrevented: enter.defaultPrevented,
          cancelPrevented: cancel.defaultPrevented,
          dialogOpen: dialog.open,
        };
      });
      await input.press('Enter');
      await browser.evaluate(() =>
        document
          .querySelector('#search-query')!
          .dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })),
      );

      expect(composition).toEqual({
        focused: true,
        arrowPrevented: false,
        enterPrevented: false,
        cancelPrevented: true,
        dialogOpen: true,
      });
      await expect(browser).toHaveURL('/');
      await expect(searchDialog(screen, 'en').getByRole('link', '中文 0')).toBeVisible();
    });
  });

  describe('dialog behavior', () => {
    test('reports an unavailable index when Pagefind fails to load', async ({
      app,
      browser,
      screen,
    }) => {
      await browser.route('**/pagefind/pagefind.js*', async (route) => {
        await route.fulfill({ status: 503, body: 'Unavailable' });
      });
      await app.open('/');
      await openSearch(screen, 'en');

      await searchInput(screen, 'en').fill('privacy');

      await expect(screen.getByRole('status')).toHaveText(searchCopy.en.error);
    });

    test('keeps the current article URL, query string, and hash unchanged while searching', async ({
      app,
      browser,
      screen,
    }) => {
      const url = `/articles/${defaultChinesePost.id}/?ref=reader#main`;
      await app.open(url);
      await openSearch(screen, 'en');

      await searchInput(screen, 'en').fill(defaultChineseSearchTerm);

      await expect(screen.getByRole('status')).toHaveText('Results: 1');
      await expect(browser).toHaveURL(url);
    });

    test(
      'closes an open language switcher when opening Search',
      { tags: ['desktop-only'] },
      async ({ app, browser, screen }) => {
        await app.open(`/articles/${defaultChinesePost.id}/`);
        await openLanguageMenu(browser, screen, 'en');

        await openSearch(screen, 'en');

        await expect(languageMenu(screen, 'en')).toBeHidden();
        await expect(searchDialog(screen, 'en')).toBeVisible();
      },
    );

    test('dismisses on Escape and restores focus to the Search button', async ({ app, screen }) => {
      await app.open(`/articles/${defaultChinesePost.id}/`);
      const entry = searchButton(screen, 'en');
      await openSearch(screen, 'en');

      await searchInput(screen, 'en').press('Escape');

      await expect(searchDialog(screen, 'en')).toBeHidden();
      await expect(entry).toBeFocused();
    });

    test('dismisses from the Close button and restores focus to the Search button', async ({
      agent,
      app,
      screen,
    }) => {
      await app.open(`/articles/${defaultChinesePost.id}/`);
      const entry = searchButton(screen, 'en');
      await openSearch(screen, 'en');

      await agent.act('Close the search dialog using the close button');

      await expect(searchDialog(screen, 'en')).toBeHidden();
      await expect(entry).toBeFocused();
    });

    test('dismisses from the backdrop and restores focus to the Search button', async ({
      app,
      screen,
    }) => {
      await app.open(`/articles/${defaultChinesePost.id}/`);
      const entry = searchButton(screen, 'en');
      await openSearch(screen, 'en');

      await screen.tapAt({ x: 4, y: 4 });

      await expect(searchDialog(screen, 'en')).toBeHidden();
      await expect(entry).toBeFocused();
    });

    test('preserves the previous query and results after reopening', async ({ app, screen }) => {
      await app.open(`/articles/${defaultChinesePost.id}/`);
      const input = searchInput(screen, 'en');
      await openSearch(screen, 'en');
      await input.fill(defaultChineseSearchTerm);
      await screen.getByRole('status').filter({ hasText: 'Results: 1' }).waitFor();
      await input.press('Escape');
      await searchDialog(screen, 'en').waitFor({ state: 'hidden' });

      await openSearch(screen, 'en');

      await expect(input).toHaveValue(defaultChineseSearchTerm);
      await expect(screen.getByRole('status')).toHaveText('Results: 1');
    });

    test('locks page scrolling while the search dialog is open', async ({
      app,
      browser,
      screen,
    }) => {
      await app.open(`/articles/${defaultChinesePost.id}/`);
      await waitForFonts(browser);
      const initialScroll = await browser.evaluate(() => window.scrollY);
      await openSearch(screen, 'en');

      await browser.mouse.move(4, 350);
      await browser.mouse.wheel(0, 600);
      await browser.evaluate(
        () =>
          new Promise<boolean>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
          ),
      );

      await expect(searchDialog(screen, 'en')).toBeVisible();
      expect(
        await browser.evaluate(
          () =>
            getComputedStyle(document.querySelector('dialog:modal')!, '::backdrop')
              .overscrollBehavior,
        ),
      ).toBe('contain');
      expect(await browser.evaluate(() => window.scrollY)).toBe(initialScroll);
    });

    test('restores page scrolling after closing the search dialog', async ({
      app,
      browser,
      screen,
    }) => {
      await app.open(`/articles/${defaultChinesePost.id}/`);
      await waitForFonts(browser);
      const initialScroll = await browser.evaluate(() => window.scrollY);
      await openSearch(screen, 'en');
      await screen.tapAt({ x: 4, y: 4 });
      await searchDialog(screen, 'en').waitFor({ state: 'hidden' });

      await browser.mouse.move(4, 350);
      await browser.mouse.wheel(0, 600);

      await expect
        .poll(() => browser.evaluate(() => window.scrollY))
        .toBeGreaterThan(initialScroll);
    });

    test('loads the Pagefind bundle lazily only on the first query', async ({
      app,
      browser,
      screen,
    }) => {
      let indexRequests = 0;
      await browser.route('**/pagefind/pagefind.js*', async (route) => {
        indexRequests++;
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/javascript' },
          body: 'export async function options() {} export async function search() { return { results: [] }; }',
        });
      });
      await app.open('/');
      await openSearch(screen, 'en');
      const requestsBeforeQuery = indexRequests;

      await searchInput(screen, 'en').fill('missing');

      await expect(screen.getByRole('status')).toHaveText(searchCopy.en.empty);
      expect(requestsBeforeQuery).toBe(0);
      expect(indexRequests).toBe(1);
    });

    test('keeps Tab focus inside the open modal dialog', async ({ app, browser, screen }) => {
      await app.open('/');
      const entry = searchButton(screen, 'en');
      await entry.focus();
      await entry.press('Enter');
      const input = searchInput(screen, 'en');
      await input.waitFor();

      await input.press('Tab');

      await expect
        .poll(() =>
          browser.evaluate(
            () =>
              document.activeElement === document.body ||
              document.activeElement?.closest('[data-search-dialog]') !== null,
          ),
        )
        .toBe(true);
    });

    test('keeps background controls inert while the modal dialog is open', async ({
      app,
      screen,
    }) => {
      await app.open('/');
      const entry = searchButton(screen, 'en');
      await entry.focus();
      await entry.press('Enter');
      const input = searchInput(screen, 'en');
      await input.waitFor();

      await entry.focus();

      await expect(input).toBeFocused();
    });

    test('does not open when pressing slash on the Search button', async ({ app, screen }) => {
      await app.open('/');
      const entry = searchButton(screen, 'en');
      await entry.focus();

      await entry.press('/');

      await expect(searchDialog(screen, 'en')).toBeHidden();
    });

    test('does not open when typing slash in another input field', async ({
      app,
      browser,
      screen,
    }) => {
      await app.open('/');
      await browser.evaluate(() => {
        const input = document.createElement('input');
        input.type = 'text';
        input.setAttribute('aria-label', 'Note');
        document.querySelector('main')?.prepend(input);
        return true;
      });
      const field = screen.getByRole('textbox', 'Note');
      await field.fill('Reader');

      await field.press('/');

      await expect(field).toHaveValue('Reader/');
      await expect(searchDialog(screen, 'en')).toBeHidden();
    });
  });
});
