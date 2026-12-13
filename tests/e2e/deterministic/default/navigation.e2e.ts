import { describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { defaultTypographyPost } from '../../../fixtures/e2e-default.ts';

describe('navigation', { tags: ['navigation'] }, () => {
  const specimenTag = defaultTypographyPost.tags[0]!;
  const legacyCases = [
    { name: 'English', path: `/blog/${defaultTypographyPost.id}/`, heading: 'Page not found' },
    { name: 'Chinese', path: `/zh/blog/${defaultTypographyPost.id}/`, heading: 'Page not found' },
  ] as const;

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

    const navigation = screen.getByRole('navigation', 'Main');
    await expect(browser).toHaveURL(`/articles/${defaultTypographyPost.id}/`);
    await expect(
      screen.getByRole('heading', defaultTypographyPost.title, { level: 1 }),
    ).toBeVisible();
    await expect(navigation.getByRole('link', 'Blog')).toHaveAttribute('aria-current', 'page');
    await expect(browser.locator('nav[aria-label="Main"] [aria-current]')).toHaveCount(1);
  });

  test('opens a tag archive from an article tag link', async ({ agent, app, browser, screen }) => {
    await app.open(`/articles/${defaultTypographyPost.id}/`);

    await agent.act('Open the {tag} tag link in the article', {
      params: { tag: `#${specimenTag}` },
    });

    const navigation = screen.getByRole('navigation', 'Main');
    await expect(browser).toHaveURL(`/articles/tag/${specimenTag}/`);
    await expect(screen.getByRole('heading', `#${specimenTag}`, { level: 1 })).toBeVisible();
    await expect(screen.getByRole('link', defaultTypographyPost.title)).toBeVisible();
    await expect(navigation.getByRole('link', 'Blog')).toHaveAttribute('aria-current', 'page');
    await expect(browser.locator('nav[aria-label="Main"] [aria-current]')).toHaveCount(1);
  });

  test('returns from a tag archive to the full article list', async ({
    agent,
    app,
    browser,
    screen,
  }) => {
    await app.open(`/articles/tag/${specimenTag}/`);

    await agent.act('Return to all posts');

    const navigation = screen.getByRole('navigation', 'Main');
    await expect(browser).toHaveURL('/articles/');
    await expect(screen.getByRole('heading', 'Blog', { level: 1 })).toBeVisible();
    await expect(navigation.getByRole('link', 'Blog')).toHaveAttribute('aria-current', 'page');
  });

  test('returns HTTP 404 and renders the site not-found page for missing routes', async ({
    app,
    request,
    screen,
  }) => {
    const response = await request.get('/definitely-missing/');
    await app.open('/definitely-missing/');

    expect(response.status).toBe(404);
    await expect(screen.getByRole('heading', 'Page not found', { level: 1 })).toBeVisible();
  });

  test('navigates back to the front page from the 404 screen', async ({
    agent,
    app,
    browser,
    screen,
  }) => {
    await app.open('/definitely-missing/');

    await agent.act('Go back to the front page');

    await expect(browser).toHaveURL('/');
    await expect(screen.getByRole('heading', 'Recent writing', { level: 1 })).toBeVisible();
  });

  test.each(legacyCases)(
    'keeps removed $name legacy /blog/ article URLs on the 404 screen without client redirect',
    async ({ path, heading }, { app, browser, request, screen }) => {
      const response = await request.get(path);
      await app.open(path);

      expect(response.status).toBe(404);
      await expect(browser).toHaveURL(path);
      await expect(screen.getByRole('heading', heading, { level: 1 })).toBeVisible();
    },
  );
});
