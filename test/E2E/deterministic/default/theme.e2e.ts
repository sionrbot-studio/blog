import { describe } from '@e2e-dev/web';
import { expect, type Locator } from 'e2e';
import { test as base } from '../../fixtures/home.ts';
import { themeToggle } from '../../support/e2e-ui.ts';

const test = base.extend<{ manualDark: Locator; systemDark: Locator }>({
  manualDark: async ({ home, agent, browser }, use) => {
    await home.toggle.waitFor();
    await agent.act('Switch to dark mode');
    await browser.locator('html.dark').waitFor();
    await use(home.toggle);
  },
  systemDark: async ({ app, browser, screen }, use) => {
    await browser.emulateMedia({ colorScheme: 'dark' });
    await app.open('/');
    await browser.locator('html.dark').waitFor();
    await use(themeToggle(screen));
  },
});

describe('theme', { tags: ['theme'] }, () => {
  test('switches from light to dark mode when clicking the theme toggle', async ({
    agent,
    browser,
    home,
    screen,
  }) => {
    await themeToggle(screen, 'en', false).waitFor();

    await agent.act('Switch to dark mode');

    await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect(home.toggle).toHaveAttribute('aria-pressed', 'true');
  });

  test('persists manual dark mode across page reload', async ({ manualDark, browser }) => {
    await browser.reload();

    await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect(manualDark).toHaveAttribute('aria-pressed', 'true');
  });

  test('keeps manual dark mode when system color scheme changes', async ({
    manualDark,
    browser,
  }) => {
    await browser.emulateMedia({ colorScheme: 'dark' });
    await browser.emulateMedia({ colorScheme: 'light' });

    await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect(manualDark).toHaveAttribute('aria-pressed', 'true');
  });

  test('persists a manual light override after reloading with a dark system theme', async ({
    agent,
    browser,
    systemDark,
  }) => {
    await agent.act('Switch back to light mode');
    await browser.locator('html:not(.dark)').waitFor();

    await browser.reload();

    await expect(browser).not.toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect(systemDark).toHaveAttribute('aria-pressed', 'false');
  });

  test('follows system color scheme switching from light to dark when unstored', async ({
    home,
    browser,
    screen,
  }) => {
    await themeToggle(screen, 'en', false).waitFor();

    await browser.emulateMedia({ colorScheme: 'dark' });

    await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect(home.toggle).toHaveAttribute('aria-pressed', 'true');
  });

  test('follows system color scheme switching from dark to light when unstored', async ({
    systemDark,
    browser,
  }) => {
    await browser.emulateMedia({ colorScheme: 'light' });

    await expect(browser).not.toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect(systemDark).toHaveAttribute('aria-pressed', 'false');
  });

  test('toggles dark mode without uncaught errors when localStorage throws SecurityError', async ({
    app,
    browser,
    screen,
  }) => {
    await browser.addInitScript(() => {
      const errors: string[] = [];
      Object.assign(window, { e2eUncaughtErrors: errors });
      window.addEventListener('error', (event) => errors.push(event.message));
      window.addEventListener('unhandledrejection', (event) => errors.push(String(event.reason)));
      Storage.prototype.getItem = () => {
        throw new DOMException('Storage unavailable', 'SecurityError');
      };
      Storage.prototype.setItem = () => {
        throw new DOMException('Storage unavailable', 'SecurityError');
      };
    });
    await browser.emulateMedia({ colorScheme: 'light' });
    await app.open('/');
    const toggle = themeToggle(screen);
    await toggle.waitFor();

    await toggle.tap();

    await expect(screen.getByRole('heading', 'Recent writing', { level: 1 })).toBeVisible();
    await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(
      await browser.evaluate(
        () => (window as unknown as { e2eUncaughtErrors: string[] }).e2eUncaughtErrors,
      ),
    ).toEqual([]);
  });
});
