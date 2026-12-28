import { describe } from '@e2e-dev/web';
import { expect } from 'e2e';
import { i18nFixture, test } from '../../fixtures/language.ts';
import { expectActiveFocusOutline, expectNoHorizontalOverflow } from '../../support/e2e-dom.ts';
import { themeToggle } from '../../support/e2e-ui.ts';

describe('i18n navigation', { tags: ['i18n'] }, () => {
  const switchLanguageGoal = 'Switch the interface language to {language}';
  const { english, chinese, sharedTag, secondPageTitle } = i18nFixture;

  const viewportFitCases = [
    { path: '/', locale: 'en' },
    { path: chinese.path['zh-Hans'], locale: 'zh-Hans' },
  ] as const;

  test('switches an English article to Chinese UI while keeping original content and hash', async ({
    agent,
    app,
    browser,
    language,
    screen,
  }) => {
    await app.open(`${english.path.en}${english.hash}`);

    await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });

    await language.expectRoute(`${english.path['zh-Hans']}${english.hash}`, 'zh-Hans');
    await expect(language.postDate).toHaveText(english.date['zh-Hans']);
    await expect(screen.getByRole('heading', english.title, { level: 1 })).toBeVisible();
    await expect(language.postContent).toContainText(english.prose);
    await expect(language.postContent).toHaveAttribute('lang', english.lang);
    await expect(browser.locator('[data-post-content] a')).toHaveAttribute(
      'href',
      english.linkHref,
    );
  });

  test(
    'switches a Chinese-UI article back to English while keeping the hash',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, language }) => {
      await app.open(`${english.path['zh-Hans']}${english.hash}`);

      await agent.act(switchLanguageGoal, { params: { language: 'English' } });

      await language.expectRoute(`${english.path.en}${english.hash}`, 'en');
      await expect(language.postDate).toHaveText(english.date.en);
    },
  );

  test(
    'updates language switcher links after an in-page hashchange',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, browser }) => {
      await app.open(english.path.en);
      await browser.evaluate((hash: string) => {
        window.location.hash = hash;
        return true;
      }, english.hash);

      await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });

      await expect(browser).toHaveURL(`${english.path['zh-Hans']}${english.hash}`);
    },
  );

  test(
    'retains Chinese UI when following an article and its tag from the Chinese blog list',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, language, screen }) => {
      await app.open('/zh/articles/');
      await agent.act('Open the article {title}', { params: { title: english.title } });
      await screen.getByRole('heading', english.title, { level: 1 }).waitFor();

      await agent.act('Open the {tag} tag link in the article', {
        params: { tag: `#${sharedTag}` },
      });

      await language.expectRoute(`/zh/articles/tag/${sharedTag}/`, 'zh-Hans');
    },
  );

  test(
    'preserves tag archive identity across language switch and reload',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, browser, language }) => {
      await app.open(`/articles/tag/${sharedTag}/`);

      await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });
      await browser.locator('html[lang="zh-Hans"]').waitFor();
      await browser.reload();

      await language.expectRoute(`/zh/articles/tag/${sharedTag}/`, 'zh-Hans');
    },
  );

  test(
    'preserves paginated archive identity across language switch and reload',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, browser, language, screen }) => {
      await app.open('/articles/2/');

      await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });
      await browser.locator('html[lang="zh-Hans"]').waitFor();
      await browser.reload();

      await language.expectRoute('/zh/articles/2/', 'zh-Hans');
      await expect(screen.getByRole('link', secondPageTitle, { exact: true })).toBeVisible();
    },
  );

  test('switches article language natively when all page scripts are blocked by CSP', async ({
    app,
    browser,
    language,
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
    await app.open(english.path.en);

    await language.switchNatively('en', '简体中文');

    await language.expectRoute(english.path['zh-Hans'], 'zh-Hans');
    await expect(language.postContent).toContainText(english.prose);
  });

  test(
    'focuses Chinese language link via keyboard with a visible focus outline',
    { tags: ['desktop-or-webkit'] },
    async ({ app, browser, language }) => {
      await app.open('/articles/');
      await language.trigger.focus();

      await language.openMenuByKeyboard(2);

      await expect(language.option('简体中文')).toBeFocused();
      await expectActiveFocusOutline(browser);
    },
  );

  test(
    'navigates to Chinese UI from the language switcher using keyboard Enter',
    { tags: ['desktop-or-webkit'] },
    async ({ app, browser, language }) => {
      await app.open('/articles/');
      await language.trigger.focus();
      await language.openMenuByKeyboard(2);

      await browser.keyboard.press('Enter');

      await expect(browser).toHaveURL('/zh/articles/');
      await expect(language.trigger).toHaveAccessibleName('语言');
      await expect(language.menu('zh-Hans')).toBeHidden();
    },
  );

  test(
    'dismisses the language menu on Escape, focusout, and outside click',
    { tags: ['desktop-or-webkit'] },
    async ({ browser, language, openArticlesMenu, screen }) => {
      await language.option('简体中文').focus();
      await browser.keyboard.press('Escape');
      await expect(openArticlesMenu).toBeHidden();
      await expect(language.trigger).toBeFocused();

      await language.openMenu('en');
      await themeToggle(screen, 'en').focus();
      await expect(openArticlesMenu).toBeHidden();

      await language.openMenu('en');
      await themeToggle(screen, 'en').tap();
      await expect(openArticlesMenu).toBeHidden();
    },
  );

  test(
    'switches from an unknown English route to the localized Chinese 404 page',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, language }) => {
      await app.open('/definitely-missing/');

      await agent.act(switchLanguageGoal, { params: { language: '简体中文' } });

      await language.expectRoute('/zh/404/', 'zh-Hans');
    },
  );

  test.each(viewportFitCases)(
    'fits the open language switcher within the viewport on $path',
    async ({ path, locale }, { app, browser, language, screen }) => {
      await app.open(path);

      await language.openMenu(locale);

      await expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(language.option('简体中文', locale)).toBeVisible();
      await expectNoHorizontalOverflow(browser);
    },
  );
});
