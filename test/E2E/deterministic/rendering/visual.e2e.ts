import { describe } from '@e2e-dev/web';
import { expect } from 'e2e';
import { test, themes } from '../../fixtures/rendering.ts';

describe('rendering visual baselines', { tags: ['visual'] }, () => {
  test.each(themes.map((mode) => ({ mode })))(
    'matches the reading specimen baseline in $mode mode',
    async ({ mode }, { openSpecimen, screen }) => {
      await openSpecimen(mode);

      await expect(screen).toHaveScreenshot(`specimen-${mode}.png`, { maxDiffPixelRatio: 0.005 });
    },
  );
});
