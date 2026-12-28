import { describe, type Browser } from '@e2e-dev/web';
import { expect } from 'e2e';
import {
  defaultChinesePost,
  defaultChineseSearchDateZh,
  defaultChineseSearchTerm,
  defaultEnglishPost,
  defaultEnglishSearchTerm,
} from '../../fixtures/posts.ts';
import { noMatchQuery, searchArticleUrl, test } from '../../fixtures/search.ts';
import { nextControlKey } from '../../support/e2e-dom.ts';
import { languageMenu, openLanguageMenu, searchCopy, themeToggle } from '../../support/e2e-ui.ts';

function startComposition() {
  const field = document.querySelector<HTMLInputElement>('#search-query')!;
  field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  field.value = '中文';
  return field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
}

async function trackPagefindRequests(browser: Browser) {
  let requests = 0;
  await browser.route('**/pagefind/pagefind.js*', async (route) => {
    requests++;
    await route.continue();
  });
  return () => requests;
}

describe('search', { tags: ['search'] }, () => {
  describe('real index', () => {
    const openAndSearchPrompt = 'Open Search and search for {query}';

    test('starts with an empty collapsed results area when opened', async ({
      agent,
      app,
      search,
    }) => {
      await app.open('/');

      await agent.act('Open Search');

      await expect(search.en.input).toBeFocused();
      await expect(search.en.input).toHaveValue('');
      await expect(search.en.input).toHaveAttribute('placeholder', searchCopy.en.placeholder);
      await expect(search.en.status).toHaveText('');
      await expect.poll(() => search.en.scrollHeight()).toBe(0);
    });

    test('finds a Chinese original once in English UI with an English article link', async ({
      agent,
      app,
      search,
    }) => {
      await app.open('/');

      await agent.act(openAndSearchPrompt, {
        params: { query: defaultChineseSearchTerm },
      });

      const link = search.en.resultLink(defaultChinesePost.title);
      await expect(search.en.status).toHaveText('Results: 1');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('href', searchArticleUrl);
    });

    test('finds a Chinese original in Chinese UI with a Chinese article link', async ({
      agent,
      app,
      search,
    }) => {
      await app.open('/zh/');

      await agent.act(openAndSearchPrompt, {
        params: { query: defaultChineseSearchTerm },
      });

      const link = search.zh.resultLink(defaultChinesePost.title);
      await expect(search.zh.status).toHaveText('找到 1 篇文章');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('href', `/zh/articles/${defaultChinesePost.id}/`);
    });

    test('finds an English original while browsing in Chinese UI', async ({
      agent,
      app,
      search,
    }) => {
      await app.open('/zh/');

      await agent.act(openAndSearchPrompt, {
        params: { query: defaultEnglishSearchTerm },
      });

      const link = search.zh.resultLink(defaultEnglishPost.title);
      await expect(link).toHaveAttribute('href', `/zh/articles/${defaultEnglishPost.id}/`);
    });

    test('navigates to a matching article with ArrowDown and Enter', async ({
      browser,
      screen,
      search,
    }) => {
      const modal = await search.open('/zh/', 'zh-Hans');
      const link = modal.resultLink(defaultChinesePost.title);
      await modal.search(defaultChineseSearchTerm, link);

      await modal.input.press('ArrowDown');
      await link.press('Enter');

      await expect(browser).toHaveURL(`/zh/articles/${defaultChinesePost.id}/`);
      await expect(
        screen.getByRole('heading', defaultChinesePost.title, { level: 1 }),
      ).toBeVisible();
    });

    test('shows an empty-state message when no articles match', async ({ agent, app, search }) => {
      await app.open('/zh/');

      await agent.act(openAndSearchPrompt, {
        params: { query: noMatchQuery },
      });

      await expect(search.zh.status).toHaveText(searchCopy['zh-Hans'].empty);
      await expect(search.zh.results).toHaveCount(0);
    });

    test('treats a whitespace-only query as empty', async ({ search }) => {
      const modal = await search.open('/');
      await modal.search(defaultEnglishSearchTerm, modal.resultLink(defaultEnglishPost.title));

      await modal.input.fill('   ');

      await expect(modal.status).toHaveText('');
      await expect(modal.results).toHaveCount(0);
      await expect.poll(() => modal.scrollHeight()).toBe(0);
    });

    test('clears results, hides Clear, and keeps input focused when clicking Clear', async ({
      agent,
      search,
    }) => {
      const modal = await search.open('/zh/', 'zh-Hans');
      await modal.search(
        noMatchQuery,
        modal.status.filter({ hasText: searchCopy['zh-Hans'].empty }),
      );

      await agent.act('Clear the search query using the clear button');

      await expect(modal.dialog).toBeVisible();
      await expect(modal.input).toHaveValue('');
      await expect(modal.input).toBeFocused();
      await expect(modal.status).toHaveText('');
      await expect(modal.clear).toBeHidden();
      await expect(modal.results).toHaveCount(0);
      await expect.poll(() => modal.scrollHeight()).toBe(0);
    });

    test('renders highlighted excerpts, localized date, and fitted dialog in dark mode', async ({
      agent,
      app,
      browser,
      screen,
      search,
    }) => {
      await app.open('/zh/');
      await themeToggle(screen, 'zh-Hans').tap();
      await browser.locator('html.dark').waitFor();

      await agent.act(openAndSearchPrompt, {
        params: { query: defaultChineseSearchTerm },
      });

      await expect(search.zh.status).toHaveText('找到 1 篇文章');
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
    test('appends the next batch and hides Show more when all results are loaded', async ({
      agent,
      controlledSearch,
    }) => {
      await controlledSearch.search('many', controlledSearch.more);

      await agent.act('Show more search results');

      await expect(controlledSearch.status).toHaveText('Results: 12');
      await expect(controlledSearch.results).toHaveCount(12);
      await expect(controlledSearch.more).toBeHidden();
    });

    test('preserves loaded batches and ignores an interrupted pagination batch after reopening', async ({
      interruptedPagination,
    }) => {
      await interruptedPagination.release();

      await expect(interruptedPagination.results).toHaveCount(20);
      await expect(interruptedPagination.more).toBeEnabled();
    });

    test('loads the remaining batch when clicking Show more after an interrupted pagination', async ({
      interruptedPagination,
    }) => {
      await interruptedPagination.release();

      await interruptedPagination.more.tap();

      await expect(interruptedPagination.results).toHaveCount(25);
      await expect(interruptedPagination.more).toBeHidden();
    });

    test('retries a failed first batch when reopened', async ({ controlledSearch }) => {
      await controlledSearch.search(
        'retry',
        controlledSearch.status.filter({ hasText: searchCopy.en.error }),
      );
      await controlledSearch.input.press('Escape');
      await controlledSearch.dialog.waitFor({ state: 'hidden' });

      await controlledSearch.open();

      await expect(controlledSearch.resultLink('retry 0')).toBeVisible();
      await expect(controlledSearch.status).toHaveText('Results: 1');
    });

    test('hides pagination immediately when the query changes', async ({
      browser,
      controlledSearch,
    }) => {
      await controlledSearch.search('many', controlledSearch.more);

      const oldPaginationHidden = await browser.evaluate(() => {
        const input = document.querySelector<HTMLInputElement>('#search-query')!;
        input.value = 'latest';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return document.querySelector<HTMLButtonElement>('[data-search-more]')!.hidden;
      });

      expect(oldPaginationHidden).toBe(true);
    });

    test('sanitizes excerpt HTML while preserving highlight marks', async ({
      browser,
      controlledSearch,
    }) => {
      await controlledSearch.search('many', controlledSearch.more);

      await controlledSearch.more.tap();

      await expect(controlledSearch.results).toHaveCount(12);
      await expect(browser.locator('[data-search-results] img')).toHaveCount(0);
      await expect(browser.locator('[data-search-results] mark')).toHaveCount(12);
      expect(await browser.evaluate(() => 'searchInjected' in window)).toBe(false);
    });

    test('discards a slow query result after a newer query completes', async ({
      browser,
      controlledSearch,
    }) => {
      await controlledSearch.input.fill('slow');
      await controlledSearch.input.press('Enter');
      await browser.locator('html[data-slow-started="true"]').waitFor();
      await controlledSearch.input.fill('latest');
      await controlledSearch.input.press('Enter');
      await controlledSearch.resultLink('latest 0').waitFor();

      await browser.evaluate(() => document.dispatchEvent(new Event('finish-slow')));
      await browser.locator('html[data-slow-complete="true"]').waitFor();

      await expect(controlledSearch.results).toHaveCount(1);
      await expect(controlledSearch.resultLink('latest 0')).toBeVisible();
      await expect(controlledSearch.resultLink('slow 0')).toHaveCount(0);
    });

    test('moves focus from the first result to the second with ArrowDown', async ({
      controlledSearch,
    }) => {
      const first = controlledSearch.resultLink('many 0');
      const second = controlledSearch.resultLink('many 1');
      await controlledSearch.search('many', second);
      await first.focus();

      await first.press('ArrowDown');

      await expect(second).toBeFocused();
    });

    test('moves focus from the second result to the first with ArrowUp', async ({
      controlledSearch,
    }) => {
      const first = controlledSearch.resultLink('many 0');
      const second = controlledSearch.resultLink('many 1');
      await controlledSearch.search('many', second);
      await second.focus();

      await second.press('ArrowUp');

      await expect(first).toBeFocused();
    });

    test('returns focus to the search input when pressing ArrowUp on the first result', async ({
      controlledSearch,
    }) => {
      const first = controlledSearch.resultLink('many 0');
      await controlledSearch.search('many', first);
      await controlledSearch.input.press('ArrowDown');

      await first.press('ArrowUp');

      await expect(controlledSearch.input).toBeFocused();
    });

    test('wraps focus to the last visible result when pressing ArrowUp in the search input', async ({
      controlledSearch,
    }) => {
      const last = controlledSearch.resultLink('many 9');
      await controlledSearch.search('many', last);

      await controlledSearch.input.press('ArrowUp');

      await expect(last).toBeFocused();
    });

    test('keeps focus in the open dialog during IME composition', async ({
      browser,
      controlledSearch,
    }) => {
      await controlledSearch.search('many', controlledSearch.resultLink('many 0'));
      await controlledSearch.input.focus();
      await browser.evaluate(startComposition);

      const events = await browser.evaluate(() => {
        const dialog = document.querySelector<HTMLDialogElement>('[data-search-dialog]')!;
        const field = document.querySelector<HTMLInputElement>('#search-query')!;
        const preventedKeys = ['ArrowDown', 'Enter', 'Escape'].filter(
          (key) =>
            !field.dispatchEvent(
              new KeyboardEvent('keydown', {
                key,
                isComposing: true,
                bubbles: true,
                cancelable: true,
              }),
            ),
        );
        const cancel = new Event('cancel', { cancelable: true });
        dialog.dispatchEvent(cancel);
        return { preventedKeys, cancelPrevented: cancel.defaultPrevented };
      });

      expect(events).toEqual({ preventedKeys: [], cancelPrevented: true });
      await expect(controlledSearch.input).toBeFocused();
      await expect(controlledSearch.dialog).toBeVisible();
      await expect(browser).toHaveURL('/');
    });

    test('submits the composed query after compositionend', async ({
      browser,
      controlledSearch,
    }) => {
      await browser.evaluate(startComposition);

      await browser.evaluate(() =>
        document
          .querySelector('#search-query')!
          .dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })),
      );
      await controlledSearch.input.press('Enter');

      await expect(controlledSearch.resultLink('中文 0')).toBeVisible();
    });
  });

  describe('dialog behavior', () => {
    test('reports an unavailable index when Pagefind fails to load', async ({
      browser,
      search,
    }) => {
      await browser.route('**/pagefind/pagefind.js*', async (route) => {
        await route.fulfill({ status: 503, body: 'Unavailable' });
      });
      const modal = await search.open('/');

      await modal.input.fill('privacy');

      await expect(modal.status).toHaveText(searchCopy.en.error);
    });

    test('keeps the current article URL, query string, and hash unchanged while searching', async ({
      browser,
      search,
    }) => {
      const url = `${searchArticleUrl}?ref=reader#main`;
      const modal = await search.open(url);

      await modal.input.fill(defaultChineseSearchTerm);

      await expect(modal.status).toHaveText('Results: 1');
      await expect(browser).toHaveURL(url);
    });

    test(
      'closes an open language switcher when opening Search',
      { tags: ['desktop-only'] },
      async ({ app, browser, screen, search }) => {
        await app.open(searchArticleUrl);
        await openLanguageMenu(browser, screen, 'en');

        await search.en.open();

        await expect(languageMenu(screen, 'en')).toBeHidden();
        await expect(search.en.dialog).toBeVisible();
      },
    );

    test('dismisses on Escape and restores focus to the Search button', async ({
      articleSearch,
    }) => {
      await articleSearch.input.press('Escape');

      await expect(articleSearch.dialog).toBeHidden();
      await expect(articleSearch.button).toBeFocused();
    });

    test('dismisses from the Close button and restores focus to the Search button', async ({
      agent,
      articleSearch,
    }) => {
      await agent.act('Close the search dialog using the close button');

      await expect(articleSearch.dialog).toBeHidden();
      await expect(articleSearch.button).toBeFocused();
    });

    test('dismisses from the backdrop and restores focus to the Search button', async ({
      articleSearch,
      screen,
    }) => {
      await screen.tapAt({ x: 4, y: 4 });

      await expect(articleSearch.dialog).toBeHidden();
      await expect(articleSearch.button).toBeFocused();
    });

    test('preserves the previous query and results after reopening', async ({ articleSearch }) => {
      await articleSearch.search(
        defaultChineseSearchTerm,
        articleSearch.status.filter({ hasText: 'Results: 1' }),
      );
      await articleSearch.input.press('Escape');
      await articleSearch.dialog.waitFor({ state: 'hidden' });

      await articleSearch.open();

      await expect(articleSearch.input).toHaveValue(defaultChineseSearchTerm);
      await expect(articleSearch.status).toHaveText('Results: 1');
    });

    test('locks page scrolling while the search dialog is open', async ({
      articleSearch,
      browser,
    }) => {
      await browser.mouse.move(4, 350);
      await browser.mouse.wheel(0, 600);
      await browser.evaluate(
        () =>
          new Promise<boolean>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
          ),
      );

      await expect(articleSearch.dialog).toBeVisible();
      expect(
        await browser.evaluate(
          () =>
            getComputedStyle(document.querySelector('dialog:modal')!, '::backdrop')
              .overscrollBehavior,
        ),
      ).toBe('contain');
      expect(await browser.evaluate(() => window.scrollY)).toBe(articleSearch.initialScroll);
    });

    test('restores page scrolling after closing the search dialog', async ({
      articleSearch,
      browser,
      screen,
    }) => {
      await screen.tapAt({ x: 4, y: 4 });
      await articleSearch.dialog.waitFor({ state: 'hidden' });

      await browser.mouse.move(4, 350);
      await browser.mouse.wheel(0, 600);

      await expect
        .poll(() => browser.evaluate(() => window.scrollY))
        .toBeGreaterThan(articleSearch.initialScroll);
    });

    test('opens the search dialog without requesting the Pagefind bundle', async ({
      browser,
      search,
    }) => {
      const requests = await trackPagefindRequests(browser);

      const modal = await search.open('/');

      await expect(modal.input).toBeFocused();
      expect(requests()).toBe(0);
    });

    test('requests the Pagefind bundle once on the first query', async ({ browser, search }) => {
      const requests = await trackPagefindRequests(browser);
      const modal = await search.open('/');

      await modal.input.fill(noMatchQuery);

      await expect(modal.status).toHaveText(searchCopy.en.empty);
      expect(requests()).toBe(1);
    });

    test('keeps Tab focus inside the open modal dialog', async ({ app, browser, search }) => {
      await app.open('/');
      await search.en.openByKeyboard();

      const tab = nextControlKey(browser);
      const focusPath = [];
      for (let step = 0; step < 3; step++) {
        await browser.keyboard.press(tab);
        focusPath.push(
          await browser.evaluate(() => {
            const active = document.activeElement;
            // Tab can pass through browser chrome between dialog controls.
            if (active === document.body) return 'chrome';
            return active?.closest('[data-search-dialog]') ? 'dialog' : 'background';
          }),
        );
      }

      expect(focusPath).toContain('dialog');
      expect(focusPath).not.toContain('background');
    });

    test('keeps background controls inert while the modal dialog is open', async ({
      app,
      search,
    }) => {
      await app.open('/');
      await search.en.openByKeyboard();

      await search.en.button.focus();

      await expect(search.en.input).toBeFocused();
    });

    test('does not open when pressing slash on the Search button', async ({ app, search }) => {
      await app.open('/');
      await search.en.button.focus();

      await search.en.button.press('/');

      await expect(search.en.dialog).toBeHidden();
    });

    test('does not open when typing slash in another input field', async ({
      app,
      browser,
      screen,
      search,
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
      await expect(search.en.dialog).toBeHidden();
    });
  });
});
