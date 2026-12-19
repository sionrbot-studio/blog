import { test as base } from '@e2e-dev/web';
import type { Locator } from 'e2e';
import { searchDialog, themeToggle } from '../support/e2e-ui.ts';

// The query occurs only in the body of src/content/blog/on-rereading.mdx.
export const article = {
  slug: 'on-rereading',
  title: 'On Rereading',
  query: 'reconnaissance',
  prose: 'The second reading is a completely different act',
  language: 'en',
} as const;

interface ReadingPage {
  home: string;
  englishPost: string;
  chinesePost: string;
  chineseArchive: string;
  heading: Locator;
  body: Locator;
  theme: Locator;
  enableDarkMode: () => Promise<void>;
}

interface SearchResults {
  dialog: Locator;
  result: Locator;
  status: Locator;
}

export const test = base.extend<{ reading: ReadingPage; matches: SearchResults }>({
  reading: async ({ app, agent, browser, screen }, use) => {
    const home = new URL(`${app.baseUrl}/`).pathname;
    const chineseArchive = `${home}zh/articles/`;
    await use({
      home,
      englishPost: `${home}articles/${article.slug}/`,
      chinesePost: `${chineseArchive}${article.slug}/`,
      chineseArchive,
      heading: screen.getByRole('heading', article.title, { level: 1, exact: true }),
      body: browser.locator('[data-post-content]'),
      theme: themeToggle(screen, 'zh-Hans'),
      async enableDarkMode() {
        await themeToggle(screen, 'zh-Hans', false).waitFor();
        await agent.act('Turn on dark mode using the theme button');
      },
    });
  },
  matches: async ({ app, agent, screen }, use) => {
    await app.open();
    await agent.act('Open Search and enter {query}. Leave the results open.', {
      params: { query: article.query },
    });
    // The same title is also linked from the home page behind the dialog.
    const dialog = searchDialog(screen, 'en');
    const result = dialog.getByRole('link', article.title, { exact: true });
    await result.waitFor();
    await use({ dialog, result, status: dialog.getByRole('status') });
  },
});
