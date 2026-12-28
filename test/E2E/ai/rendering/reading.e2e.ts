import { describe } from '@e2e-dev/web';
import { test } from '../../fixtures/rendering.ts';
import { positionReadingContent, readingCheckpoints } from '../../support/e2e-reading.ts';

const checkpointCases = readingCheckpoints
  .filter(({ name }) => name === 'wide table' || name === 'wide KaTeX equation')
  .map((checkpoint) => ({ ...checkpoint, mode: 'dark' as const }));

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
      async ({ assertion, mode, selector }, { agent, browser, openSpecimen }) => {
        await openSpecimen(mode);
        await positionReadingContent(browser, selector);

        // Pixels are the evidence: DOM text cannot establish visible contrast or occlusion.
        await agent.assert(`${assertion} (current theme: ${mode} mode)`, { vision: 'only' });
      },
    );
  },
);
