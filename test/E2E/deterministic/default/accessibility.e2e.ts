import { describe } from '@e2e-dev/web';
import { test } from '../../fixtures/home.ts';
import { expect } from 'e2e';
import { expectActiveFocusOutline, nextControlKey } from '../../support/e2e-dom.ts';

describe('accessibility', { tags: ['accessibility'] }, () => {
  test('reveals the skip link on the first keyboard tab', async ({ home, browser }) => {
    const tab = nextControlKey(browser);

    await browser.keyboard.press(tab);

    await expect(home.skip).toBeFocused();
    await expect(home.skip).toBeVisible();
  });

  test('moves keyboard focus to main content when activating the skip link', async ({
    home,
    browser,
    screen,
  }) => {
    const tab = nextControlKey(browser);
    await browser.keyboard.press(tab);
    await home.skip.waitFor();

    await browser.keyboard.press('Enter');

    await expect(screen.getByRole('main')).toBeFocused();
  });

  test('toggles dark mode from the keyboard with Space', async ({ home, browser }) => {
    const tab = nextControlKey(browser);
    await browser.keyboard.press(tab);
    await browser.keyboard.press(tab);
    await browser.keyboard.press(tab);

    await browser.keyboard.press('Space');

    await expect(home.toggle).toBeFocused();
    await expect(home.toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
  });

  test('tabs through header controls to the Blog link with a visible focus outline', async ({
    home,
    browser,
  }) => {
    const tab = nextControlKey(browser);

    for (let step = 0; step < 5; step++) {
      await browser.keyboard.press(tab);
    }

    await expect(home.blog).toBeFocused();
    await expectActiveFocusOutline(browser);
  });
});
