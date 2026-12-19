import { describe } from '@e2e-dev/web';
import { expect } from 'e2e';
import { test } from '../../fixtures/rendering.ts';
import { readingCheckpoints } from '../../support/e2e-reading.ts';

describe('rendering reading layout', { tags: ['rendering'] }, () => {
  test('scrolls wide tables, code blocks, and KaTeX equations locally without page overflow', async ({
    browser,
    openSpecimen,
  }) => {
    await openSpecimen('light');
    // Off-screen math uses content-visibility: auto; scroll it into view before measuring overflow.
    await browser.locator('.katex-display').scrollIntoView();

    const geometry = await browser.evaluate(
      (selectors) => {
        return {
          width: innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          tableDisplay: getComputedStyle(document.querySelector('table')!).display,
          containers: selectors.map((selector) => {
            const node = document.querySelector<HTMLElement>(selector)!;
            node.scrollLeft = 80;
            return {
              selector,
              width: node.clientWidth,
              scrollWidth: node.scrollWidth,
              scrollLeft: node.scrollLeft,
              overflow: getComputedStyle(node).overflowX,
            };
          }),
        };
      },
      readingCheckpoints.map(({ selector }) => selector),
    );

    await expect(browser.locator('.table-scroll > table')).toHaveCount(1);
    await expect(browser.locator('.katex-display')).toHaveCount(1);
    expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.width + 1);
    expect(geometry.tableDisplay).toBe('table');
    for (const container of geometry.containers) {
      expect(container.overflow).toBe('auto');
      expect(container.width).toBeLessThanOrEqual(geometry.width);
      expect(container.scrollWidth).toBeGreaterThan(container.width);
      expect(container.scrollLeft).toBeGreaterThan(0);
    }
  });
});
