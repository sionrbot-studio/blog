import { test as base, type Browser } from '@e2e-dev/web';
import type { Locator, Screen } from 'e2e';
import { waitForFonts } from '../support/e2e-dom.ts';
import {
  mockSearchIndex,
  openSearch,
  searchButton,
  searchCopy,
  searchDialog,
  searchInput,
  searchResults,
  type UILocale,
} from '../support/e2e-ui.ts';
import { defaultChinesePost } from './posts.ts';

export const noMatchQuery = 'zzzxxyyqqnomatch';
export const searchArticleUrl = `/articles/${defaultChinesePost.id}/`;

const controlledIndexScript = `export async function options() {}
let failedOnce = false;
export async function search(query) {
  if (query === 'slow') {
    document.documentElement.dataset.slowStarted = 'true';
    await new Promise(resolve => document.addEventListener('finish-slow', resolve, { once: true }));
    document.documentElement.dataset.slowComplete = 'true';
  }
  return { results: Array.from({ length: query === 'paged' ? 25 : query === 'many' ? 12 : 1 }, (_, i) => ({
    data: async () => {
      if (query === 'retry' && !failedOnce) {
        failedOnce = true;
        throw new Error('Temporary fragment failure');
      }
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

export interface SearchModal {
  button: Locator;
  dialog: Locator;
  input: Locator;
  results: Locator;
  status: Locator;
  clear: Locator;
  close: Locator;
  more: Locator;
  resultLink: (title: string) => Locator;
  open: () => Promise<void>;
  openByKeyboard: () => Promise<void>;
  search: (query: string, ready: Locator) => Promise<void>;
  scrollHeight: () => Promise<number>;
}

export interface SearchUi {
  en: SearchModal;
  zh: SearchModal;
  open: (path: string, locale?: UILocale) => Promise<SearchModal>;
}

export interface InterruptedPagination extends SearchModal {
  release: () => Promise<void>;
}

export interface ArticleSearchModal extends SearchModal {
  initialScroll: number;
}

function createSearchModal(browser: Browser, screen: Screen, locale: UILocale): SearchModal {
  const button = searchButton(screen, locale);
  const dialog = searchDialog(screen, locale);
  const input = searchInput(screen, locale);
  const results = searchResults(screen, locale);
  const status = screen.getByRole('status');
  const clear = screen.getByRole('button', searchCopy[locale].clear);
  const close = screen.getByRole('button', searchCopy[locale].close);
  const more = screen.getByRole('button', searchCopy[locale].more);

  return {
    button,
    dialog,
    input,
    results,
    status,
    clear,
    close,
    more,
    resultLink(title) {
      return dialog.getByRole('link', title);
    },
    async open() {
      await openSearch(screen, locale);
    },
    async openByKeyboard() {
      await button.focus();
      await button.press('Enter');
      await input.waitFor();
    },
    async search(query, ready) {
      await input.fill(query);
      await ready.waitFor();
    },
    async scrollHeight() {
      return browser.evaluate(
        () => document.querySelector('[data-search-scroll]')!.getBoundingClientRect().height,
      );
    },
  };
}

export const test = base.extend<{
  search: SearchUi;
  controlledSearch: SearchModal;
  interruptedPagination: InterruptedPagination;
  articleSearch: ArticleSearchModal;
}>({
  search: async ({ app, browser, screen }, use) => {
    const en = createSearchModal(browser, screen, 'en');
    const zh = createSearchModal(browser, screen, 'zh-Hans');
    const modals: Record<UILocale, SearchModal> = { en, 'zh-Hans': zh };
    await use({
      en,
      zh,
      async open(path, locale = 'en') {
        await app.open(path);
        const modal = modals[locale];
        await modal.open();
        return modal;
      },
    });
  },
  controlledSearch: async ({ browser, search }, use) => {
    await mockSearchIndex(browser, controlledIndexScript);
    const modal = await search.open('/');
    await use(modal);
  },
  interruptedPagination: async ({ browser, controlledSearch }, use) => {
    await controlledSearch.search('paged', controlledSearch.more);
    await controlledSearch.more.tap();
    await controlledSearch.resultLink('paged 19').waitFor();
    await controlledSearch.more.tap();
    await browser.locator('html[data-paged-started="true"]').waitFor();
    await controlledSearch.close.tap();
    await controlledSearch.open();
    await controlledSearch.more.waitFor();
    await use({
      ...controlledSearch,
      async release() {
        await browser.evaluate(() => {
          document.documentElement.dataset.pagedReleased = 'true';
          return document.dispatchEvent(new Event('finish-paged'));
        });
        await browser.locator('html[data-paged-complete="true"]').waitFor();
      },
    });
  },
  articleSearch: async ({ app, browser, search }, use) => {
    await app.open(searchArticleUrl);
    await waitForFonts(browser);
    const initialScroll = await browser.evaluate(() => window.scrollY);
    await search.en.open();
    await use({ ...search.en, initialScroll });
  },
});
