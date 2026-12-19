import { test as base } from '@e2e-dev/web';
import type { Locator } from 'e2e';
import { themeToggle } from '../support/e2e-ui.ts';

interface Home {
  heading: Locator;
  skip: Locator;
  navigation: Locator;
  blog: Locator;
  toggle: Locator;
}

// Lazy per-test setup leaves the page unopened for cases that install scripts first.
export const test = base.extend<{ home: Home }>({
  home: async ({ app, screen }, use) => {
    await app.open();
    const navigation = screen.getByRole('navigation', 'Main');
    await use({
      heading: screen.getByRole('heading', 'Recent writing', { level: 1 }),
      skip: screen.getByRole('link', 'Skip to content'),
      navigation,
      blog: navigation.getByRole('link', 'Blog'),
      toggle: themeToggle(screen),
    });
  },
});
