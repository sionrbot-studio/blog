import { describe, test } from '@e2e-dev/web';
import { expect, type Screen } from 'e2e';
import type { Browser } from '@e2e-dev/web';
import { defaultTypographyPost } from '../../fixtures/posts.ts';

async function expectBlogCurrent(screen: Screen, browser: Browser) {
  const navigation = screen.getByRole('navigation', 'Main');
  await expect(navigation.getByRole('link', 'Blog')).toHaveAttribute('aria-current', 'page');
  await expect(browser.locator('nav[aria-label="Main"] [aria-current]')).toHaveCount(1);
}

describe('navigation', { tags: ['navigation'] }, () => {
  const postPath = `/articles/${defaultTypographyPost.id}/`;
  const specimenTag = defaultTypographyPost.tags[0]!;
  const archivePath = `/articles/tag/${specimenTag}/`;
  const missingPath = '/definitely-missing/';

  test('opens an article from the blog list and keeps Blog marked as current', async ({
    agent,
    app,
    browser,
    screen,
  }) => {
    await app.open('/articles/');

    await agent.act('Open the article {title}', {
      params: { title: defaultTypographyPost.title },
    });

    await expect(browser).toHaveURL(postPath);
    await expect(
      screen.getByRole('heading', defaultTypographyPost.title, { level: 1 }),
    ).toBeVisible();
    await expectBlogCurrent(screen, browser);
  });

  test(
    'opens a tag archive from an article tag link',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, browser, screen }) => {
      await app.open(postPath);

      await agent.act('Open the {tag} tag link in the article', {
        params: { tag: `#${specimenTag}` },
      });

      await expect(browser).toHaveURL(archivePath);
      await expect(screen.getByRole('heading', `#${specimenTag}`, { level: 1 })).toBeVisible();
      await expect(screen.getByRole('link', defaultTypographyPost.title)).toBeVisible();
      await expectBlogCurrent(screen, browser);
    },
  );

  test(
    'returns from a tag archive to the full article list',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, browser, screen }) => {
      await app.open(archivePath);

      await agent.act('Return to all posts');

      await expect(browser).toHaveURL('/articles/');
      await expect(screen.getByRole('heading', 'Blog', { level: 1 })).toBeVisible();
      await expectBlogCurrent(screen, browser);
    },
  );

  test('returns HTTP 404 and renders the site not-found page for missing routes', async ({
    app,
    request,
    screen,
  }) => {
    const response = await request.get(missingPath);
    await app.open(missingPath);

    expect(response.status).toBe(404);
    await expect(screen.getByRole('heading', 'Page not found', { level: 1 })).toBeVisible();
  });

  test(
    'navigates back to the front page from the 404 screen',
    { tags: ['desktop-or-webkit'] },
    async ({ agent, app, browser, screen }) => {
      await app.open(missingPath);

      await agent.act('Go back to the front page');

      await expect(browser).toHaveURL('/');
      await expect(screen.getByRole('heading', 'Recent writing', { level: 1 })).toBeVisible();
    },
  );
});
