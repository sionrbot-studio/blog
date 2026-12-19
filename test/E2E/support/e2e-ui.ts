import type { Browser } from '@e2e-dev/web';
import type { Screen } from 'e2e';

export type UILocale = 'en' | 'zh-Hans';

export const searchCopy = {
  en: {
    open: 'Search',
    dialog: 'Search',
    input: 'Search articles',
    placeholder: 'Enter a word or phrase to search all articles',
    close: 'Close search',
    clear: 'Clear',
    more: 'Show more results',
    empty: 'No matching articles. Try another word or phrase.',
    error: 'Search could not load. Reload the page to try again.',
    languageNav: 'Language',
    themeToggle: 'Toggle dark mode',
  },
  'zh-Hans': {
    open: '搜索',
    dialog: '搜索',
    input: '搜索文章',
    placeholder: '输入关键词或短语，搜索全部文章',
    close: '关闭搜索',
    clear: '清除',
    more: '显示更多结果',
    empty: '没有找到相关文章，请换个关键词或短语。',
    error: '搜索未能加载，请刷新页面后重试。',
    languageNav: '语言',
    themeToggle: '切换深色模式',
  },
} as const;

export function themeToggle(screen: Screen, locale: UILocale = 'en', pressed?: boolean) {
  return screen.getByRole('button', searchCopy[locale].themeToggle, { pressed });
}

/**
 * `<summary>` and `<nav>` in LanguageSwitcher.astro intentionally share `aria-label`,
 * so `getByLabel` becomes ambiguous once `<details>` opens; centralize the trigger selector here.
 */
export function languageTrigger(browser: Browser) {
  return browser.locator('[data-language-switcher] summary');
}

export function languageMenu(screen: Screen, locale: UILocale = 'en') {
  return screen.getByRole('navigation', searchCopy[locale].languageNav);
}

export async function openLanguageMenu(browser: Browser, screen: Screen, locale: UILocale = 'en') {
  await languageTrigger(browser).tap();
  await languageMenu(screen, locale).waitFor();
}

export async function switchLanguage(
  browser: Browser,
  screen: Screen,
  fromLocale: UILocale,
  targetLabel: 'English' | '简体中文',
) {
  await openLanguageMenu(browser, screen, fromLocale);
  await languageMenu(screen, fromLocale).getByRole('link', targetLabel, { exact: true }).tap();
}

export function searchButton(screen: Screen, locale: UILocale = 'en') {
  return screen.getByRole('button', searchCopy[locale].open, { exact: true });
}

export function searchDialog(screen: Screen, locale: UILocale = 'en') {
  return screen.getByRole('dialog', searchCopy[locale].dialog);
}

export function searchInput(screen: Screen, locale: UILocale = 'en') {
  return screen.getByRole('searchbox', searchCopy[locale].input);
}

export function searchResults(screen: Screen, locale: UILocale = 'en') {
  return searchDialog(screen, locale).getByRole('list').getByRole('listitem');
}

export async function openSearch(screen: Screen, locale: UILocale = 'en') {
  await searchButton(screen, locale).tap();
  await searchInput(screen, locale).waitFor();
}

export async function mockSearchIndex(browser: Browser, body: string) {
  await browser.route('**/pagefind/pagefind.js*', async (route) => {
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/javascript' },
      body,
    });
  });
}
