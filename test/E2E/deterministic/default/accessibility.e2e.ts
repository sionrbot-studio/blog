import { describe } from '@e2e-dev/web';
import { test } from '../../fixtures/home.ts';
import { expect } from 'e2e';
import { defaultTypographyPost } from '../../fixtures/posts.ts';
import {
  expectActiveFocusOutline,
  expectNoHorizontalOverflow,
  nextControlKey,
} from '../../support/e2e-dom.ts';
import { themeToggle } from '../../support/e2e-ui.ts';

describe('accessibility', { tags: ['accessibility'] }, () => {
  const defaultRoutes = [
    { path: '/' },
    { path: '/articles/' },
    { path: '/about/' },
    { path: `/articles/${defaultTypographyPost.id}/` },
  ] as const;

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

  test('navigates to the Blog page from the keyboard with Enter', async ({
    home,
    browser,
    screen,
  }) => {
    await home.blog.focus();

    await browser.keyboard.press('Enter');

    await expect(browser).toHaveURL(/\/articles\/?$/);
    await expect(screen.getByRole('heading', 'Blog', { level: 1 })).toBeVisible();
  });

  test.each(defaultRoutes)(
    'fits the target viewport without horizontal overflow on $path',
    async ({ path }, { app, browser, screen }) => {
      await app.open(path);

      await expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(screen.getByRole('navigation', 'Main')).toBeVisible();
      await expect(themeToggle(screen)).toBeVisible();
      await expectNoHorizontalOverflow(browser);
    },
  );
});
