import { beforeEach, describe, test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { waitForFonts } from '../../../support/e2e-dom.ts';

describe('rendering reading layout', { tags: ['rendering'] }, () => {
  beforeEach(async ({ app, screen }) => {
    await app.open('/articles/e2e-rendering/');
    await screen.getByRole('heading', 'E2E rendering specimen').waitFor();
  });

  test('scrolls wide tables, code blocks, and KaTeX equations locally without page overflow', async ({
    browser,
  }) => {
    // Off-screen math uses content-visibility: auto; scroll it into view before measuring overflow.
    await browser.locator('.katex-display').scrollIntoView();
    await waitForFonts(browser);

    const geometry = await browser.evaluate(() => {
      const selectors = ['.table-scroll', '.prose pre', '.katex-display'];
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
    });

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

  test('keeps embedded breakout newsletter inputs interactive while submission stays disabled', async ({
    agent,
    screen,
  }) => {
    const email = screen.getByLabel('Email address');

    await agent.act('Enter {email} into the newsletter email field without submitting', {
      params: { email: 'reader@example.test' },
    });

    await expect(email).toHaveValue('reader@example.test');
    await expect(screen.getByRole('button', 'Subscribe')).toBeDisabled();
  });
});
