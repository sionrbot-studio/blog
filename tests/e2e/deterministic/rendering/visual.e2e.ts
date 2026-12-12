import { describe, test } from '@e2e-dev/web';
import type { Browser } from '@e2e-dev/web';
import { expect, type App, type Screen } from 'e2e';
import { waitForFonts } from '../../../support/e2e-dom.ts';

const screenshotOptions = { maxDiffPixelRatio: 0.005 } as const;

async function openSpecimen(
  app: App,
  browser: Browser,
  screen: Screen,
  colorScheme: 'light' | 'dark',
) {
  await browser.emulateMedia({ colorScheme });
  await app.open('/articles/e2e-rendering/');
  await screen.getByRole('heading', 'E2E rendering specimen').waitFor();
  if (colorScheme === 'dark') {
    await browser.locator('html.dark').waitFor();
  }
  await waitForFonts(browser);
}

describe('rendering visual baselines', { tags: ['visual'] }, () => {
  test('matches the reading specimen baseline in light mode', async ({ app, browser, screen }) => {
    await openSpecimen(app, browser, screen, 'light');

    await expect(screen).toHaveScreenshot('specimen-light.png', screenshotOptions);
  });

  test('matches the reading specimen baseline in dark mode', async ({ app, browser, screen }) => {
    await openSpecimen(app, browser, screen, 'dark');

    await expect(screen).toHaveScreenshot('specimen-dark.png', screenshotOptions);
  });

  test('matches the embedded newsletter baseline in dark mode', async ({
    app,
    browser,
    screen,
  }) => {
    await openSpecimen(app, browser, screen, 'dark');

    await expect(browser.locator('.not-prose.breakout')).toHaveScreenshot(
      'newsletter-dark.png',
      screenshotOptions,
    );
  });
});
