import { test as base } from '@e2e-dev/web';
import { waitForFonts } from '../support/e2e-dom.ts';
import { renderingPost } from './posts.ts';

export const themes = ['light', 'dark'] as const;
type Theme = (typeof themes)[number];

export const test = base.extend<{ openSpecimen: (theme: Theme) => Promise<void> }>({
  openSpecimen: async ({ app, browser, screen }, use) => {
    await use(async (colorScheme) => {
      await browser.emulateMedia({ colorScheme });
      await app.open(`/articles/${renderingPost.id}/`);
      await screen.getByRole('heading', renderingPost.title, { level: 1 }).waitFor();
      await browser.locator(colorScheme === 'dark' ? 'html.dark' : 'html:not(.dark)').waitFor();
      await waitForFonts(browser);
    });
  },
});
