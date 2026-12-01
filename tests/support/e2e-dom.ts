import type { Browser } from '@e2e-dev/web';
import { expect } from 'e2e';

export async function nextControlKey(browser: Browser): Promise<'Alt+Tab' | 'Tab'> {
  // macOS WebKit uses Option-Tab for links unless full keyboard navigation is enabled.
  // https://support.apple.com/guide/safari/keyboard-shortcuts-and-gestures-cpsh003/mac
  const macWebKit = await browser.evaluate(
    () => /Macintosh/.test(navigator.userAgent) && /Version\/.*Safari\//.test(navigator.userAgent),
  );
  return macWebKit ? 'Alt+Tab' : 'Tab';
}

export async function expectActiveFocusOutline(browser: Browser) {
  expect(
    await browser.evaluate(() => {
      const element = document.activeElement;
      if (!element) return false;
      const style = getComputedStyle(element);
      return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
    }),
  ).toBe(true);
}

export async function expectNoHorizontalOverflow(browser: Browser) {
  const size = await browser.evaluate(async () => {
    await document.fonts.ready;
    return { width: document.documentElement.scrollWidth, viewport: window.innerWidth };
  });
  expect(size.width).toBeLessThanOrEqual(size.viewport + 1);
  return size;
}

export async function viewportWidth(browser: Browser): Promise<number> {
  return browser.evaluate(() => window.innerWidth);
}
