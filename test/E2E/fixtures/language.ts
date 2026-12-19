import { test as base } from '@e2e-dev/web';
import { expect, type Locator } from 'e2e';
import {
  chinesePost,
  englishPost,
  i18nFirstPage,
  i18nPosts,
} from '../../../tests/fixtures/i18n.ts';
import { nextControlKey } from '../support/e2e-dom.ts';
import {
  languageMenu,
  languageTrigger,
  openLanguageMenu,
  switchLanguage,
  type UILocale,
} from '../support/e2e-ui.ts';

export type LanguageLabel = 'English' | '简体中文';

const sharedTag = englishPost.tags[0];
if (!sharedTag) throw new Error('Expected at least one tag on englishPost');

const secondPagePost = i18nPosts.find((post) => !i18nFirstPage.includes(post.id));
if (!secondPagePost) throw new Error('Expected a second-page post in i18nPosts');

export const i18nFixture = {
  english: {
    id: englishPost.id,
    title: englishPost.title,
    lang: englishPost.lang ?? 'en',
    hash: '#original-section',
    path: {
      en: `/articles/${englishPost.id}/`,
      'zh-Hans': `/zh/articles/${englishPost.id}/`,
    },
    date: {
      en: 'January 12, 2025',
      'zh-Hans': '2025年1月12日',
    },
    prose: 'This English paragraph stays unchanged.',
    linkHref: '/about/',
  },
  chinese: {
    id: chinesePost.id,
    title: chinesePost.title,
    lang: chinesePost.lang ?? 'zh-Hans',
    path: {
      en: `/articles/${chinesePost.id}/`,
      'zh-Hans': `/zh/articles/${chinesePost.id}/`,
    },
    prose: '这段中文正文保持不变。',
    code: 'const message = "中文原文";',
  },
  sharedTag,
  secondPageTitle: secondPagePost.title,
} as const;

export interface LanguageControls {
  trigger: Locator;
  postContent: Locator;
  postDate: Locator;
  menu: (locale?: UILocale) => Locator;
  option: (label: LanguageLabel, locale?: UILocale) => Locator;
  openMenu: (locale?: UILocale) => Promise<void>;
  switchNatively: (fromLocale: UILocale, targetLabel: LanguageLabel) => Promise<void>;
  openMenuByKeyboard: (tabSteps: number, locale?: UILocale) => Promise<void>;
  expectRoute: (path: string, locale: UILocale) => Promise<void>;
}

export const test = base.extend<{ language: LanguageControls; openArticlesMenu: Locator }>({
  language: async ({ browser, screen }, use) => {
    const root = browser.locator('html');
    await use({
      trigger: languageTrigger(browser),
      postContent: browser.locator('[data-post-content]'),
      postDate: browser.locator('article time'),
      menu: (locale: UILocale = 'en') => languageMenu(screen, locale),
      option: (label: LanguageLabel, locale: UILocale = 'en') =>
        languageMenu(screen, locale).getByRole('link', label, { exact: true }),
      openMenu: (locale: UILocale = 'en') => openLanguageMenu(browser, screen, locale),
      switchNatively: (fromLocale: UILocale, targetLabel: LanguageLabel) =>
        switchLanguage(browser, screen, fromLocale, targetLabel),
      async openMenuByKeyboard(tabSteps: number, locale: UILocale = 'en') {
        const tab = nextControlKey(browser);
        await browser.keyboard.press('Enter');
        await languageMenu(screen, locale).waitFor();
        for (let step = 0; step < tabSteps; step++) {
          await browser.keyboard.press(tab);
        }
      },
      async expectRoute(path: string, locale: UILocale) {
        await expect(browser).toHaveURL(path);
        await expect(root).toHaveAttribute('lang', locale);
      },
    });
  },
  openArticlesMenu: async ({ app, browser, screen }, use) => {
    await app.open('/articles/');
    await openLanguageMenu(browser, screen, 'en');
    await use(languageMenu(screen, 'en'));
  },
});
