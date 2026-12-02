import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { positionReadingContent, readingCheckpoints } from '../../../support/e2e-reading.ts';

test('a reader can visually read wide content and use the embedded newsletter in light and dark modes', async ({
  app,
  agent,
  browser,
  screen,
}) => {
  await app.open('/articles/e2e-rendering/');
  await expect(screen.getByRole('heading', 'E2E rendering specimen')).toBeVisible();
  for (const mode of ['light', 'dark'] as const) {
    await browser.emulateMedia({ colorScheme: mode });
    if (mode === 'dark') {
      await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
    }
    for (const checkpoint of readingCheckpoints) {
      await positionReadingContent(browser, checkpoint.selector);
      // Pixels are the evidence: DOM text cannot establish visible contrast or occlusion.
      await agent.assert(`${checkpoint.assertion} (current theme: ${mode} mode)`, {
        vision: 'only',
      });
    }
    await positionReadingContent(browser, '.not-prose.breakout');
    await expect(screen.getByRole('heading', 'Fixture newsletter')).toBeVisible();
    await agent.assert(
      `The Fixture newsletter heading, description, Email address field and Subscribe button are visually readable and laid out without overlapping each other in ${mode} mode. The button may be muted because subscription is disabled.`,
      { vision: 'only' },
    );
  }
  await expect(screen.getByRole('button', 'Subscribe')).toBeDisabled();
  await screen.getByLabel('Email address').fill('reader@example.test');
  await expect(screen.getByLabel('Email address')).toHaveValue('reader@example.test');
});
