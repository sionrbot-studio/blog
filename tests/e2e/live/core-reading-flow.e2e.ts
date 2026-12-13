import { describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { themeToggle } from '../../support/e2e-ui.ts';

describe('core reading flow', { tags: ['core-flow'] }, () => {
  const article = {
    slug: 'on-rereading',
    title: 'On Rereading',
    query: 'reconnaissance',
  } as const;

  test('discovers an article via search, switches UI to Chinese while preserving original prose, and reads in dark mode', async ({
    agent,
    app,
    browser,
    screen,
  }) => {
    const basePath = new URL(app.baseUrl).pathname.replace(/\/$/, '');
    await browser.emulateMedia({ colorScheme: 'light' });
    await app.open();

    // Split across page navigations so each goal has a known screen state and caches cleanly.
    await agent.act('Open Search, search for {query}, and open the article {title}', {
      params: { query: article.query, title: article.title },
    });
    await screen.getByRole('heading', article.title, { level: 1 }).waitFor();

    await agent.act('Switch the interface language to {language}', {
      params: { language: '简体中文' },
    });
    await browser.locator('html[lang="zh-Hans"]').waitFor();

    await agent.act('Switch the page to dark mode');

    await expect(browser).toHaveURL(`${basePath}/zh/articles/${article.slug}/`);
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
    await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect(themeToggle(screen, 'zh-Hans')).toHaveAttribute('aria-pressed', 'true');
    await expect(screen.getByRole('heading', article.title, { level: 1 })).toBeVisible();
    await expect(browser.locator('[data-post-content]')).toHaveAttribute('lang', 'en');
    await expect(screen.getByRole('link', '← 返回全部文章')).toHaveAttribute(
      'href',
      `${basePath}/zh/articles/`,
    );
    await agent.assert(
      'The dark-mode article page shows the English article "On Rereading" with Chinese UI chrome, legible high-contrast typography, and no clipped or overlapping header or body text',
      { vision: true },
    );
  });
});
