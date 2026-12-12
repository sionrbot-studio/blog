import { describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { openSearch, searchDialog, searchInput, switchLanguage } from '../../../support/e2e-ui.ts';

describe('production subpath', { tags: ['production-path'] }, () => {
  const articleTitle = 'Production path article';
  const articlePath = '/blog/articles/production-path/';
  const zhArticlePath = '/blog/zh/articles/production-path/';
  const searchToken = 'pathconnectiontoken';

  test('opens an article from the subpath home page', async ({ app, browser, screen }) => {
    await app.open('/blog/');

    await screen.getByRole('link', articleTitle).tap();

    await expect(browser).toHaveURL(articlePath);
    await expect(screen.getByRole('heading', articleTitle, { level: 1 })).toBeVisible();
    await expect(screen.getByRole('article')).toContainText(
      `The original article contains ${searchToken}.`,
    );
  });

  test('finds the subpath article through real Pagefind search in English UI', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(articlePath);
    await openSearch(screen, 'en');

    await searchInput(screen, 'en').fill(searchToken);

    const resultLink = searchDialog(screen, 'en').getByRole('link', articleTitle);
    await expect(browser).toHaveURL(articlePath);
    await expect(screen.getByRole('status')).toHaveText('Results: 1');
    await expect(resultLink).toHaveCount(1);
    await expect(resultLink).toHaveAttribute('href', articlePath);
  });

  test('switches a subpath article to Chinese UI while keeping original content', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(articlePath);

    await switchLanguage(browser, screen, 'en', '简体中文');

    await expect(browser).toHaveURL(zhArticlePath);
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
    await expect(screen.getByRole('heading', articleTitle, { level: 1 })).toBeVisible();
    await expect(browser.locator('[data-post-content]')).toHaveAttribute('lang', 'en');
    await expect(screen.getByRole('link', '← 返回全部文章')).toHaveAttribute(
      'href',
      '/blog/zh/articles/',
    );
  });

  test('navigates to the subpath article from Chinese search results', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/blog/zh/');
    await openSearch(screen, 'zh-Hans');
    const resultLink = searchDialog(screen, 'zh-Hans').getByRole('link', articleTitle);
    await searchInput(screen, 'zh-Hans').fill(searchToken);
    await resultLink.waitFor();

    await resultLink.tap();

    await expect(browser).toHaveURL(zhArticlePath);
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
    await expect(screen.getByRole('heading', articleTitle, { level: 1 })).toBeVisible();
    await expect(screen.getByRole('article')).toContainText(
      `The original article contains ${searchToken}.`,
    );
  });
});
