import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { defaultTypographyPost } from '../../../fixtures/e2e-default.ts';
import {
  expectActiveFocusOutline,
  expectNoHorizontalOverflow,
  nextControlKey,
} from '../../../support/e2e-dom.ts';

test('keyboard users can skip navigation to the main content', async ({ app, browser, screen }) => {
  await browser.emulateMedia({ colorScheme: 'light' });
  await app.open('/');
  const tab = await nextControlKey(browser);
  await browser.keyboard.press(tab);
  const skip = screen.getByRole('link', 'Skip to content');
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await browser.keyboard.press('Enter');
  await expect(screen.getByRole('main')).toBeFocused();
});

test('keyboard users can activate navigation and theme controls with visible focus', async ({
  app,
  browser,
  screen,
}) => {
  await browser.emulateMedia({ colorScheme: 'light' });
  await app.open('/');
  const tab = await nextControlKey(browser);
  await browser.keyboard.press(tab);
  await browser.keyboard.press(tab);
  await browser.keyboard.press(tab);
  const toggle = screen.getByRole('button', 'Toggle dark mode');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await browser.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
  await browser.keyboard.press(tab);
  await expect(browser.locator('[data-language-switcher] summary')).toBeFocused();
  await browser.keyboard.press(tab);
  const blogLink = screen.getByRole('navigation', 'Main').getByRole('link', 'Blog');
  await expect(blogLink).toBeFocused();
  await expectActiveFocusOutline(browser);
  await browser.keyboard.press('Enter');
  await expect(browser).toHaveURL(/\/articles\/?$/);
  await expect(screen.getByRole('heading', 'Blog', { level: 1 })).toBeVisible();
});

for (const path of [
  '/',
  '/articles/',
  '/about/',
  '/contact/',
  `/articles/${defaultTypographyPost.id}/`,
]) {
  test(`default page ${path} fits the target viewport`, async ({ app, browser, screen }) => {
    await app.open(path);
    await expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(screen.getByRole('navigation', 'Main')).toBeVisible();
    await expect(screen.getByRole('button', 'Toggle dark mode')).toBeVisible();
    await expectNoHorizontalOverflow(browser);
  });
}
