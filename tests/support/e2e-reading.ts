import type { Browser } from '@e2e-dev/web';
import { waitForFonts } from './e2e-dom.ts';

export const readingCheckpoints = [
  {
    name: 'wide table',
    selector: '.table-scroll',
    assertion:
      'The visible table has legible Identifier and Value column headers and a legible Wide row label. Its text has visible contrast against its background and is not obscured by another element. The long Value may extend horizontally inside the table; the whole value need not fit onscreen.',
  },
  {
    name: 'long code block',
    selector: '.prose pre',
    assertion:
      'The visible code block contains discernible text with visible contrast against its background, without another element covering the visible line. The long unbroken line may continue horizontally inside the code block; the whole line need not fit onscreen.',
  },
  {
    name: 'wide KaTeX equation',
    selector: '.katex-display',
    assertion:
      'The visible mathematical expression has discernible x symbols, subscripts and plus signs with visible contrast against its background, without overlapping surrounding content. The long expression may continue horizontally inside its own area; the entire equation need not fit onscreen.',
  },
] as const;

/** Position the actual content inside the viewport before capturing a visual judgment screenshot. */
export async function positionReadingContent(browser: Browser, selector: string) {
  await browser.locator(selector).waitFor();
  await waitForFonts(browser);
  const bounds = await browser.evaluate((query) => {
    const matches = document.querySelectorAll<HTMLElement>(query);
    if (matches.length !== 1) {
      return {
        count: matches.length,
        top: 0,
        bottom: 0,
        height: 0,
        viewportHeight: innerHeight,
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
      };
    }
    const node = matches[0]!;
    node.scrollIntoView({ block: 'center', behavior: 'instant' });
    const rect = node.getBoundingClientRect();
    return {
      count: 1,
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      viewportHeight: innerHeight,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: innerWidth,
    };
  }, selector);
  if (bounds.count !== 1) {
    throw new Error(`Expected exactly 1 element for ${selector}, found ${bounds.count}`);
  }
  if (bounds.height <= 0 || bounds.top < 0 || bounds.bottom > bounds.viewportHeight) {
    throw new Error(`Element ${selector} did not fit inside viewport after scrollIntoView`);
  }
  if (bounds.documentWidth > bounds.viewportWidth + 1) {
    throw new Error(
      `Horizontal page overflow detected while positioning ${selector} (${bounds.documentWidth} > ${bounds.viewportWidth})`,
    );
  }
}
