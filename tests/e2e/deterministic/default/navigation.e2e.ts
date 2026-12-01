import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { defaultTypographyPost } from '../../../fixtures/e2e-default.ts';

const specimenTag = defaultTypographyPost.tags[0]!;

test('a reader opens an article, follows its tag, and returns to all posts', async ({
  app,
  browser,
  screen,
}) => {
  await app.open('/');
  const navigation = screen.getByRole('navigation', 'Main');
  await navigation.getByRole('link', 'Blog').tap();
  await expect(browser).toHaveURL(/\/articles\/?$/);
  await expect(screen.getByRole('heading', 'Blog', { level: 1 })).toBeVisible();
  await screen.getByRole('link', defaultTypographyPost.title).tap();
  await expect(browser).toHaveURL(new RegExp(`/articles/${defaultTypographyPost.id}/?$`));
  await expect(
    screen.getByRole('heading', defaultTypographyPost.title, { level: 1 }),
  ).toBeVisible();
  await expect(navigation.getByRole('link', 'Blog')).toHaveAttribute('aria-current', 'page');
  await expect(browser.locator('nav[aria-label="Main"] [aria-current]')).toHaveCount(1);
  await screen.getByRole('article').getByRole('link', `#${specimenTag}`).tap();
  await expect(browser).toHaveURL(new RegExp(`/articles/tag/${specimenTag}/?$`));
  await expect(screen.getByRole('heading', `#${specimenTag}`, { level: 1 })).toBeVisible();
  await expect(screen.getByRole('link', defaultTypographyPost.title)).toBeVisible();
  await expect(navigation.getByRole('link', 'Blog')).toHaveAttribute('aria-current', 'page');
  await expect(browser.locator('nav[aria-label="Main"] [aria-current]')).toHaveCount(1);
  await screen.getByRole('link', 'All posts').tap();
  await expect(browser).toHaveURL(/\/articles\/?$/);
  await expect(screen.getByRole('heading', 'Blog', { level: 1 })).toBeVisible();
  await expect(navigation.getByRole('link', 'Blog')).toHaveAttribute('aria-current', 'page');
});

test('a missing route serves the site 404 with noindex and a working home link', async ({
  app,
  browser,
  screen,
}) => {
  const response = await fetch(new URL('/definitely-missing/', app.baseUrl));
  expect(response.status).toBe(404);
  const html = await response.text();
  expect(html).toContain('Page not found');
  await app.open('/definitely-missing/');
  await expect(screen.getByRole('heading', 'Page not found', { level: 1 })).toBeVisible();
  await expect(browser.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(browser.locator('link[rel="canonical"]')).toHaveCount(0);
  await screen.getByRole('link', 'Back to the front page').tap();
  await expect(browser).toHaveURL('/');
  await expect(screen.getByRole('heading', 'Recent writing', { level: 1 })).toBeVisible();
});

for (const prefix of ['', '/zh']) {
  test(`removed ${prefix || 'English'} article and tag addresses stay 404`, async ({
    app,
    browser,
  }) => {
    for (const suffix of [`${defaultTypographyPost.id}/`, `tag/${specimenTag}/`]) {
      const legacy = `${prefix}/blog/${suffix}`;
      const response = await fetch(`${app.baseUrl!.replace(/\/$/, '')}${legacy}`, {
        redirect: 'manual',
      });
      expect(response.status).toBe(404);
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('refresh')).toBeNull();
      expect(await response.text()).not.toMatch(/http-equiv=["']refresh["']/i);
      await app.open(legacy);
      await expect(browser).toHaveURL(legacy);
      await expect(browser.locator('meta[http-equiv="refresh"]')).toHaveCount(0);
      await app.open(`${prefix}/articles/${suffix}`);
      await expect(browser).toHaveURL(`${prefix}/articles/${suffix}`);
      await expect(browser.locator('html')).toHaveAttribute('lang', prefix ? 'zh-Hans' : 'en');
    }
  });
}
