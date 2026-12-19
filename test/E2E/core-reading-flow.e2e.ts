import { describe } from '@e2e-dev/web';
import { expect } from 'e2e';
import { article, test } from './fixtures/reading.ts';

describe('core reading flow', { tags: ['core-flow'], agent: 'reader' }, () => {
  test('reads the English search result in dark mode with Chinese controls', async ({
    agent,
    browser,
    matches,
    reading,
    screen,
  }) => {
    // Wait at each navigation boundary before handing the new screen to the agent.
    await agent.act('Open {title} from the search results dialog', {
      params: { title: article.title },
    });
    await matches.dialog.waitFor({ state: 'hidden' });
    await browser.waitForURL(reading.englishPost);
    await reading.heading.waitFor();
    await agent.act('Use the Language menu to switch to {language}', {
      params: { language: '简体中文' },
    });
    await reading.enableDarkMode();

    const root = browser.locator('html');
    await expect(browser).toHaveURL(reading.chinesePost);
    await expect(root).toHaveAttribute('lang', 'zh-Hans');
    await expect(browser).toHaveClass(root, /\bdark\b/);
    await expect(reading.theme).toHaveAttribute('aria-pressed', 'true');
    await expect(reading.heading).toBeVisible();
    await expect(reading.heading).toHaveAttribute('lang', article.language);
    await expect(reading.body).toHaveAttribute('lang', article.language);
    await expect(reading.body).toBeVisible();
    await expect(reading.body).toContainText(article.prose);
    await expect(screen.getByRole('link', '← 返回全部文章')).toHaveAttribute(
      'href',
      reading.chineseArchive,
    );
    await agent.assert(
      'The visible header and English article text are legible against the dark background, with no overlapping or horizontally clipped text.',
      { vision: true },
    );
  });

  test('lists the original once even though both locales serve it', async ({
    matches,
    reading,
  }) => {
    await expect(matches.dialog.getByRole('searchbox')).toHaveValue(article.query);
    await expect(matches.status).toHaveText('Results: 1');
    await expect(matches.dialog.getByRole('link')).toHaveCount(1);
    await expect(matches.result).toHaveAttribute('href', reading.englishPost);
    await expect(matches.result).toHaveAttribute('lang', article.language);
  });

  test('removes the previous article when the next search has no matches', async ({
    agent,
    browser,
    matches,
    reading,
  }) => {
    await agent.act('Replace the entire search query with {query}. Keep the dialog open.', {
      params: { query: 'zzxnonexistentarticlezzx' },
    });

    await expect(matches.status).toHaveText('No matching articles. Try another word or phrase.');
    await expect(matches.dialog.getByRole('link')).toHaveCount(0);
    await expect(browser).toHaveURL(reading.home);
  });

  test('keeps the reader’s dark preference after reloading the localized article', async ({
    app,
    browser,
    reading,
  }) => {
    await app.open(reading.chinesePost);
    await reading.enableDarkMode();
    await browser.locator('html.dark').waitFor();

    await browser.reload();

    await expect(browser).toHaveURL(reading.chinesePost);
    await expect(browser).toHaveClass(browser.locator('html'), /\bdark\b/);
    await expect
      .poll(() => browser.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
      .toBe('dark');
    await expect(reading.theme).toHaveAttribute('aria-pressed', 'true');
    await expect(reading.body).toContainText(article.prose);
  });
});
