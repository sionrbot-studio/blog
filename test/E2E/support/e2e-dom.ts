import type { Browser } from '@e2e-dev/web';
import { expect } from 'e2e';

export function nextControlKey(browser: Browser): 'Alt+Tab' | 'Tab' {
  // macOS WebKit uses Option-Tab for links unless full keyboard navigation is enabled.
  // https://support.apple.com/guide/safari/keyboard-shortcuts-and-gestures-cpsh003/mac
  return browser.name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
}

export async function waitForFonts(browser: Browser) {
  await browser.evaluate(async () => {
    await document.fonts.ready;
    return true;
  });
}

export async function expectActiveFocusOutline(browser: Browser) {
  await expect
    .poll(() =>
      browser.evaluate(() => {
        const element = document.activeElement;
        if (!element) return false;
        const style = getComputedStyle(element);
        return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
      }),
    )
    .toBe(true);
}

export async function expectNoHorizontalOverflow(browser: Browser) {
  await expect
    .poll(() =>
      browser.evaluate(async () => {
        await document.fonts.ready;
        return document.documentElement.scrollWidth <= window.innerWidth + 1;
      }),
    )
    .toBe(true);
}

export async function doubleRootFontSize(browser: Browser) {
  await browser.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
    return true;
  });
}
