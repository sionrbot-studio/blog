import { describe, test } from '@e2e-dev/web';
import type { Browser } from '@e2e-dev/web';
import { expect, type App, type Screen } from 'e2e';
import { positionReadingContent, readingCheckpoints } from '../../../support/e2e-reading.ts';

const themes = ['light', 'dark'] as const;
type ThemeMode = (typeof themes)[number];

const checkpointCases = themes.flatMap((mode) =>
  readingCheckpoints.map((checkpoint) => ({ ...checkpoint, mode })),
);

async function openRenderingSpecimen(app: App, browser: Browser, screen: Screen, mode: ThemeMode) {
  await browser.emulateMedia({ colorScheme: mode });
  await app.open('/articles/e2e-rendering/');
  await screen.getByRole('heading', 'E2E rendering specimen', { level: 1 }).waitFor();
  if (mode === 'dark') {
    await browser.locator('html.dark').waitFor();
  }
}

describe(
  'rendering visual legibility',
  {
    tags: ['visual', 'ai'],
    agentContext:
      'A reading-focused personal blog. Judge the visible rendering of tables, code, mathematics, and embedded sections for legibility, contrast, and overlap.',
  },
  () => {
    test.each(checkpointCases)(
      'renders $name legibly without overlap in $mode mode',
      async ({ assertion, mode, selector }, { agent, app, browser, screen }) => {
        await openRenderingSpecimen(app, browser, screen, mode);
        await positionReadingContent(browser, selector);

        // Pixels are the evidence: DOM text cannot establish visible contrast or occlusion.
        await agent.assert(`${assertion} (current theme: ${mode} mode)`, { vision: 'only' });
      },
    );

    test.each(themes.map((mode) => ({ mode })))(
      'renders the embedded breakout newsletter legibly in $mode mode',
      async ({ mode }, { agent, app, browser, screen }) => {
        await openRenderingSpecimen(app, browser, screen, mode);
        await positionReadingContent(browser, '.not-prose.breakout');

        await expect(screen.getByRole('heading', 'Fixture newsletter')).toBeVisible();
        await expect(screen.getByRole('button', 'Subscribe')).toBeDisabled();
        await agent.assert(
          `The Fixture newsletter heading, description, Email address field and Subscribe button are visually readable and laid out without overlapping each other in ${mode} mode. The button may be muted because subscription is disabled.`,
          { vision: 'only' },
        );
      },
    );
  },
);
