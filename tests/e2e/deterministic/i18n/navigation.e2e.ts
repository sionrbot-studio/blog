import { describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import {
  expectActiveFocusOutline,
  expectNoHorizontalOverflow,
  nextControlKey,
} from '../../../support/e2e-dom.ts';
import {
  languageMenu,
  languageTrigger,
  openLanguageMenu,
  switchLanguage,
  themeToggle,
  type UILocale,
} from '../../../support/e2e-ui.ts';

describe('i18n navigation', { tags: ['i18n'] }, () => {
  const switchLanguageGoal = 'Switch the interface language to {language}';

  const storagePrecedenceCases = [
    { path: '/articles/', stored: 'zh-Hans', expectedLang: 'en' },
    { path: '/zh/articles/', stored: 'en', expectedLang: 'zh-Hans' },
  ] as const;

  const viewportFitCases = [
    { path: '/', locale: 'en' as UILocale },
    { path: '/articles/', locale: 'en' as UILocale },
    { path: '/about/', locale: 'en' as UILocale },
    { path: '/contact/', locale: 'en' as UILocale },
    { path: '/articles/original-chinese/', locale: 'en' as UILocale },
    { path: '/zh/', locale: 'zh-Hans' as UILocale },
    { path: '/zh/articles/', locale: 'zh-Hans' as UILocale },
    { path: '/zh/about/', locale: 'zh-Hans' as UILocale },
    { path: '/zh/contact/', locale: 'zh-Hans' as UILocale },
    { path: '/zh/articles/original-chinese/', locale: 'zh-Hans' as UILocale },
  ] as const;

  test('switches an English article to Chinese UI while keeping original content and hash', async ({
    agent,
    app,
    browser,
    screen,
  }) => {
    await app.open('/articles/original-english/#original-section');

    await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });

    await expect(browser).toHaveURL('/zh/articles/original-english/#original-section');
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
    await expect(browser.locator('article time')).toHaveText('2025年1月12日');
    await expect(screen.getByRole('heading', 'An English original', { level: 1 })).toBeVisible();
    await expect(browser.locator('[data-post-content]')).toContainText(
      'This English paragraph stays unchanged.',
    );
    await expect(browser.locator('[data-post-content]')).toHaveAttribute('lang', 'en');
    await expect(browser.locator('[data-post-content] a')).toHaveAttribute('href', '/about/');
  });

  test('switches a Chinese-UI article back to English while keeping the hash', async ({
    agent,
    app,
    browser,
  }) => {
    await app.open('/zh/articles/original-english/#original-section');

    await agent.act(switchLanguageGoal, { params: { language: 'English' } });

    await expect(browser).toHaveURL('/articles/original-english/#original-section');
    await expect(browser.locator('html')).toHaveAttribute('lang', 'en');
    await expect(browser.locator('article time')).toHaveText('January 12, 2025');
  });

  test('updates language switcher links after an in-page hashchange', async ({
    agent,
    app,
    browser,
  }) => {
    await app.open('/articles/original-english/');
    await browser.evaluate(() => {
      window.location.hash = '#original-section';
      return true;
    });

    await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });

    await expect(browser).toHaveURL('/zh/articles/original-english/#original-section');
  });

  test('keeps Chinese article prose intact when switching from English to Chinese UI', async ({
    agent,
    app,
    browser,
    screen,
  }) => {
    await app.open('/articles/original-chinese/');

    await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });

    await expect(browser).toHaveURL('/zh/articles/original-chinese/');
    await expect(screen.getByRole('heading', '一篇中文原文', { level: 1 })).toBeVisible();
    await expect(browser.locator('[data-post-content]')).toHaveAttribute('lang', 'zh-Hans');
    await expect(browser.locator('[data-post-content]')).toContainText('这段中文正文保持不变。');
    await expect(browser.locator('[data-post-content]')).toContainText(
      'const message = "中文原文";',
    );
  });

  test('retains Chinese UI when following an article and its tag from the Chinese blog list', async ({
    agent,
    app,
    browser,
    screen,
  }) => {
    await app.open('/zh/articles/');
    await agent.act('Open the article {title}', { params: { title: 'An English original' } });
    await screen.getByRole('heading', 'An English original', { level: 1 }).waitFor();

    await agent.act('Open the {tag} tag link in the article', { params: { tag: '#shared' } });

    await expect(browser).toHaveURL('/zh/articles/tag/shared/');
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
  });

  test('preserves tag archive identity across language switch and reload', async ({
    agent,
    app,
    browser,
  }) => {
    await app.open('/articles/tag/shared/');

    await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });
    await browser.locator('html[lang="zh-Hans"]').waitFor();
    await browser.reload();

    await expect(browser).toHaveURL('/zh/articles/tag/shared/');
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
  });

  test('preserves paginated archive identity across language switch and reload', async ({
    agent,
    app,
    browser,
    screen,
  }) => {
    await app.open('/articles/2/');

    await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });
    await browser.locator('html[lang="zh-Hans"]').waitFor();
    await browser.reload();

    await expect(browser).toHaveURL('/zh/articles/2/');
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
    await expect(screen.getByRole('link', 'Older article 1', { exact: true })).toBeVisible();
  });

  test.each(storagePrecedenceCases)(
    'lets URL override browser locale and stored preferences on $path',
    async ({ path, stored, expectedLang }, { app, browser }) => {
      await browser.addInitScript((locale: string) => {
        localStorage.setItem('locale', locale);
        localStorage.setItem('language', locale);
        document.cookie = `locale=${locale}; path=/`;
      }, stored);
      await app.open(path);

      await browser.reload();

      await expect(browser).toHaveURL(path);
      await expect(browser.locator('html')).toHaveAttribute('lang', expectedLang);
    },
  );

  test('switches article language natively when all page scripts are blocked by CSP', async ({
    app,
    browser,
    screen,
  }) => {
    // @e2e-dev/web has no javaScriptEnabled option; CSP blocks page scripts while keeping instrumentation intact.
    await browser.route('**/', async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        status: response.status,
        headers: { ...response.headers, 'content-security-policy': "script-src 'none'" },
        body: await response.text(),
      });
    });
    await app.open('/articles/original-english/');

    await switchLanguage(browser, screen, 'en', '简体中文');

    await expect(browser).toHaveURL('/zh/articles/original-english/');
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
    await expect(browser.locator('[data-post-content]')).toContainText(
      'This English paragraph stays unchanged.',
    );
  });

  test('focuses Chinese language link via keyboard with a visible focus outline', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/articles/');
    const tab = nextControlKey(browser);
    await languageTrigger(browser).focus();

    await browser.keyboard.press('Enter');
    await languageMenu(screen, 'en').waitFor();
    await browser.keyboard.press(tab);
    await browser.keyboard.press(tab);

    await expect(screen.getByRole('link', '简体中文', { exact: true })).toBeFocused();
    await expectActiveFocusOutline(browser);
  });

  test('navigates to Chinese UI from the language switcher using keyboard Enter', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/articles/');
    const tab = nextControlKey(browser);
    await languageTrigger(browser).focus();
    await browser.keyboard.press('Enter');
    await languageMenu(screen, 'en').waitFor();
    await browser.keyboard.press(tab);
    await browser.keyboard.press(tab);

    await browser.keyboard.press('Enter');

    await expect(browser).toHaveURL('/zh/articles/');
    await expect(languageTrigger(browser)).toHaveAccessibleName('语言');
    await expect(languageMenu(screen, 'zh-Hans')).toBeHidden();
  });

  test('dismisses the language menu on Escape and returns focus to the trigger', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/articles/');
    await openLanguageMenu(browser, screen, 'en');
    await screen.getByRole('link', '简体中文', { exact: true }).focus();

    await browser.keyboard.press('Escape');

    await expect(languageMenu(screen, 'en')).toBeHidden();
    await expect(languageTrigger(browser)).toBeFocused();
  });

  test('dismisses the language menu when focus moves outside', async ({ app, browser, screen }) => {
    await app.open('/articles/');
    await openLanguageMenu(browser, screen, 'en');

    await themeToggle(screen, 'en').focus();

    await expect(languageMenu(screen, 'en')).toBeHidden();
  });

  test('dismisses the language menu when clicking outside', async ({ app, browser, screen }) => {
    await app.open('/articles/');
    await openLanguageMenu(browser, screen, 'en');

    await themeToggle(screen, 'en').tap();

    await expect(languageMenu(screen, 'en')).toBeHidden();
  });

  test('switches from an unknown English route to the localized Chinese 404 page', async ({
    agent,
    app,
    browser,
  }) => {
    await app.open('/definitely-missing/');

    await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });

    await expect(browser).toHaveURL('/zh/404/');
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
  });

  test('switches from the Chinese 404 page back to the English 404 page', async ({
    agent,
    app,
    browser,
  }) => {
    await app.open('/zh/404/');

    await agent.act(switchLanguageGoal, { params: { language: 'English' } });

    await expect(browser).toHaveURL('/404.html');
    await expect(browser.locator('html')).toHaveAttribute('lang', 'en');
  });

  test.each(viewportFitCases)(
    'fits the open language switcher within the viewport on $path',
    async ({ path, locale }, { app, browser, screen }) => {
      await app.open(path);

      await openLanguageMenu(browser, screen, locale);

      await expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(
        languageMenu(screen, locale).getByRole('link', '简体中文', { exact: true }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(browser);
    },
  );
});
