import { describe, test } from '@e2e-dev/web';
import type { Browser } from '@e2e-dev/web';
import { type App, type Screen } from 'e2e';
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
      'A reading-focused personal blog. Judge the visible rendering of tables, code, and mathematics for legibility, contrast, and overlap.',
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
  },
);
