import { describe } from '@e2e-dev/web';
import { expect } from 'e2e';
import { test } from '../../fixtures/preview.ts';
import { openSearch, searchDialog, searchInput, themeToggle } from '../../support/e2e-ui.ts';

describe('deployed preview', () => {
  test('serves the English home page', async ({ preview, browser }) => {
    const heading = browser.locator('h1');
    const status = await preview.open('/');

    expect(status).toBe(200);
    await expect(browser.locator('html')).toHaveAttribute('lang', 'en');
    await expect(heading).toBeVisible();
    await expect(heading).toHaveText(/\S/);
    await preview.expectNoViolations();
  });

  test.each([
    { from: 'light', to: 'dark', start: 'html:not(.dark)', end: 'html.dark', pressed: 'true' },
    { from: 'dark', to: 'light', start: 'html.dark', end: 'html:not(.dark)', pressed: 'false' },
  ] as const)(
    'switches from $from to $to mode',
    async ({ from, start, end, pressed }, { preview, browser, screen }) => {
      const toggle = themeToggle(screen);
      await browser.emulateMedia({ colorScheme: from });
      await preview.open('/');
      await browser.locator(start).waitFor();

      await toggle.tap();

      await expect(browser.locator(end)).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-pressed', pressed);
      await preview.expectNoViolations();
    },
  );

  test('finds articles with Pagefind under the deployed CSP', async ({ preview, screen }) => {
    const dialog = searchDialog(screen);
    await preview.open('/');
    await openSearch(screen);

    await searchInput(screen).fill(process.env.E2E_PREVIEW_SEARCH_QUERY || 'typography');

    await expect(dialog.getByRole('status')).toHaveText(/^Results:\s*[1-9]\d*$/);
    await expect(dialog.getByRole('list').getByRole('link')).not.toHaveCount(0);
    await preview.expectNoViolations();
  });

  test('serves the Chinese home page', async ({ preview, browser }) => {
    const heading = browser.locator('h1');
    const status = await preview.open('/zh/');

    expect(status).toBe(200);
    await expect(browser.locator('html')).toHaveAttribute('lang', 'zh-Hans');
    await expect(heading).toBeVisible();
    await expect(heading).toHaveText(/\p{Script=Han}/u);
    await preview.expectNoViolations();
  });

  test('serves the custom page with HTTP 404 for a missing route', async ({ preview, browser }) => {
    const status = await preview.open('/definitely-missing-preview-check/');

    expect(status).toBe(404);
    await expect(browser.locator('h1')).toContainText('Page not found');
    await preview.expectNoViolations();
  });
});
