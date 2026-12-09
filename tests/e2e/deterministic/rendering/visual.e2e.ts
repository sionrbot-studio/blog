import { describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';

const screenshotOptions = { maxDiffPixelRatio: 0.005 } as const;

describe('rendering visual baselines', { tags: ['visual'] }, () => {
  test('matches the reading specimen baseline in light mode', async ({ app, browser, screen }) => {
    await browser.emulateMedia({ colorScheme: 'light' });
    await app.open('/articles/e2e-rendering/');
    await screen.getByRole('heading', 'E2E rendering specimen').waitFor();
    await browser.evaluate(async () => {
      await document.fonts.ready;
      return true;
    });

    await expect(screen).toHaveScreenshot('specimen-light.png', screenshotOptions);
  });

  test('matches the reading specimen baseline in dark mode', async ({ app, browser, screen }) => {
    await browser.emulateMedia({ colorScheme: 'dark' });
    await app.open('/articles/e2e-rendering/');
    await screen.getByRole('heading', 'E2E rendering specimen').waitFor();
    await browser.locator('html.dark').waitFor();
    await browser.evaluate(async () => {
      await document.fonts.ready;
      return true;
    });

    await expect(screen).toHaveScreenshot('specimen-dark.png', screenshotOptions);
  });

  test('matches the embedded newsletter baseline in dark mode', async ({
    app,
    browser,
    screen,
  }) => {
    await browser.emulateMedia({ colorScheme: 'dark' });
    await app.open('/articles/e2e-rendering/');
    await screen.getByRole('heading', 'E2E rendering specimen').waitFor();
    await browser.locator('html.dark').waitFor();
    await browser.evaluate(async () => {
      await document.fonts.ready;
      return true;
    });

    await expect(browser.locator('.not-prose.breakout')).toHaveScreenshot(
      'newsletter-dark.png',
      screenshotOptions,
    );
  });
});
