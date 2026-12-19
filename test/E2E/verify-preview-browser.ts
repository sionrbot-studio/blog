import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

interface ConsoleMessage {
  type(): string;
  text(): string;
  location(): { url: string; lineNumber: number; columnNumber: number };
}

interface PlaywrightResponse {
  status(): number;
  url(): string;
}

interface PlaywrightLocator {
  first(): PlaywrightLocator;
  waitFor(options?: { state?: 'attached' | 'visible' | 'hidden'; timeout?: number }): Promise<void>;
  click(options?: { timeout?: number }): Promise<void>;
  fill(value: string, options?: { timeout?: number }): Promise<void>;
  getAttribute(name: string, options?: { timeout?: number }): Promise<string | null>;
  textContent(options?: { timeout?: number }): Promise<string | null>;
  count(): Promise<number>;
}

interface PlaywrightPage {
  on(event: 'console', listener: (message: ConsoleMessage) => void): void;
  on(event: 'pageerror', listener: (error: Error) => void): void;
  goto(
    url: string,
    options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle'; timeout?: number },
  ): Promise<PlaywrightResponse | null>;
  locator(selector: string): PlaywrightLocator;
  evaluate<T>(fn: () => T): Promise<T>;
  waitForFunction(
    fn: () => boolean,
    arg?: unknown,
    options?: { timeout?: number },
  ): Promise<unknown>;
  keyboard: {
    press(key: string): Promise<void>;
  };
}

interface PlaywrightContext {
  addInitScript(script: () => void): Promise<void>;
  exposeFunction(name: string, callback: (...args: string[]) => void): Promise<void>;
  newPage(): Promise<PlaywrightPage>;
  close(): Promise<void>;
}

interface PlaywrightBrowser {
  newContext(options?: {
    viewport?: { width: number; height: number };
    colorScheme?: 'light' | 'dark';
  }): Promise<PlaywrightContext>;
  close(): Promise<void>;
}

interface PlaywrightCore {
  chromium: {
    launch(options?: { headless?: boolean; args?: string[] }): Promise<PlaywrightBrowser>;
  };
}

function loadPlaywright(): PlaywrightCore {
  const require = createRequire(import.meta.url);
  const webRequire = createRequire(require.resolve('@e2e-dev/web'));
  return webRequire('playwright-core') as PlaywrightCore;
}

export function resolvePreviewUrl(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): URL {
  const positional = argv.find((arg) => arg !== '--')?.trim();
  const raw = positional || env.APP_URL?.trim() || env.PREVIEW_URL?.trim();
  if (!raw) {
    throw new Error(
      'Missing preview URL. Pass a positional URL or set APP_URL / PREVIEW_URL.\nUsage: node test/E2E/verify-preview-browser.ts <url>',
    );
  }
  const url = new URL(raw);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error(
      'Preview URL must be an HTTP(S) site root without credentials, query, or fragment',
    );
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

export interface PreviewBrowserOptions {
  readonly searchQuery?: string;
  readonly timeoutMs?: number;
}

/**
 * Lightweight, zero-LLM Chromium verification for deployed preview URLs.
 * Catches real CSP/console/runtime errors, Pagefind WASM execution, dark mode toggle,
 * Chinese UI routing, and edge 404 handling.
 */
export async function verifyPreviewBrowser(
  baseUrl: string | URL,
  options: PreviewBrowserOptions = {},
): Promise<void> {
  const base = typeof baseUrl === 'string' ? resolvePreviewUrl([baseUrl], {}) : baseUrl;
  const searchQuery = options.searchQuery ?? 'typography';
  const timeoutMs = options.timeoutMs ?? 15_000;

  const homeUrl = new URL('', base).href;
  const zhUrl = new URL('zh/', base).href;
  const missingUrl = new URL('definitely-missing-preview-check/', base).href;

  const failures: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const cspViolations: string[] = [];

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    headless: true,
    args: process.env.CI === 'true' ? ['--no-sandbox'] : [],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'light',
    });

    await context.exposeFunction(
      '__previewRecordCspViolation',
      (violatedDirective: string, blockedURI: string, sourceFile: string) => {
        cspViolations.push(
          `violated="${violatedDirective}" blocked="${blockedURI || '(inline)'}" source="${sourceFile || '(unknown)'}"`,
        );
      },
    );

    await context.addInitScript(() => {
      window.addEventListener('securitypolicyviolation', (event) => {
        const record = (
          window as unknown as {
            __previewRecordCspViolation?: (
              violatedDirective: string,
              blockedURI: string,
              sourceFile: string,
            ) => void;
          }
        ).__previewRecordCspViolation;
        record?.(
          event.effectiveDirective || event.violatedDirective,
          event.blockedURI,
          event.sourceFile,
        );
      });
    });

    const page = await context.newPage();

    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      const locationUrl = message.location().url;
      // Chromium logs a built-in network error for the intentional 404 navigation check.
      if (locationUrl === missingUrl && /\b404\b/.test(text)) return;
      consoleErrors.push(locationUrl ? `${text} (${locationUrl})` : text);
    });

    page.on('pageerror', (error) => {
      pageErrors.push(error.message || String(error));
    });

    // 1. Home page: HTTP 200, non-empty h1, <html lang="en">
    const homeResponse = await page.goto(homeUrl, { waitUntil: 'load', timeout: timeoutMs });
    if (!homeResponse || homeResponse.status() !== 200) {
      failures.push(
        `home (${homeUrl}): expected HTTP 200, got ${homeResponse?.status() ?? 'none'}`,
      );
    }
    const homeLang = await page.locator('html').getAttribute('lang', { timeout: timeoutMs });
    if (homeLang !== 'en') {
      failures.push(
        `home (${homeUrl}): expected <html lang="en">, got ${JSON.stringify(homeLang)}`,
      );
    }
    const homeHeading = (
      await page.locator('h1').first().textContent({ timeout: timeoutMs })
    )?.trim();
    if (!homeHeading) {
      failures.push(`home (${homeUrl}): expected non-empty <h1>`);
    }

    // 2. Dark/light theme toggle flips html.dark cleanly
    const themeButton = page.locator('[data-theme-toggle]').first();
    await themeButton.waitFor({ state: 'visible', timeout: timeoutMs });
    const darkBefore = await page.evaluate(() =>
      document.documentElement.classList.contains('dark'),
    );
    await themeButton.click({ timeout: timeoutMs });
    const darkAfter = await page.evaluate(() =>
      document.documentElement.classList.contains('dark'),
    );
    if (darkAfter === darkBefore) {
      failures.push(
        `theme toggle: expected html.dark to flip from ${String(darkBefore)}, remained ${String(darkAfter)}`,
      );
    }
    await themeButton.click({ timeout: timeoutMs });
    const darkRestored = await page.evaluate(() =>
      document.documentElement.classList.contains('dark'),
    );
    if (darkRestored !== darkBefore) {
      failures.push(
        `theme toggle: expected html.dark to flip back to ${String(darkBefore)}, got ${String(darkRestored)}`,
      );
    }

    // 3. Search dialog + Pagefind WASM query (verifies 'wasm-unsafe-eval' CSP works)
    const searchTrigger = page.locator('button[data-search-open]:not([disabled])').first();
    await searchTrigger.waitFor({ state: 'visible', timeout: timeoutMs });
    await searchTrigger.click({ timeout: timeoutMs });
    const searchInput = page.locator('#search-query');
    await searchInput.waitFor({ state: 'visible', timeout: timeoutMs });
    await searchInput.fill(searchQuery, { timeout: timeoutMs });
    try {
      await page.waitForFunction(
        () => {
          const status = document.querySelector('[data-search-status]')?.textContent?.trim() ?? '';
          const links = document.querySelectorAll('[data-search-results] a[data-result-link]');
          return /^Results:\s*[1-9]\d*/.test(status) && links.length > 0;
        },
        undefined,
        { timeout: timeoutMs },
      );
    } catch {
      const statusText = (await page.locator('[data-search-status]').textContent())?.trim() ?? '';
      const resultCount = await page.locator('[data-search-results] a[data-result-link]').count();
      failures.push(
        `search (${searchQuery}): expected "Results: <n>" and >=1 link, got status=${JSON.stringify(statusText)} links=${resultCount}`,
      );
    }
    await page.keyboard.press('Escape');

    // 4. Chinese UI at /zh/
    const zhResponse = await page.goto(zhUrl, { waitUntil: 'load', timeout: timeoutMs });
    if (!zhResponse || zhResponse.status() !== 200) {
      failures.push(`zh (${zhUrl}): expected HTTP 200, got ${zhResponse?.status() ?? 'none'}`);
    }
    const zhLang = await page.locator('html').getAttribute('lang', { timeout: timeoutMs });
    if (zhLang !== 'zh-Hans') {
      failures.push(`zh (${zhUrl}): expected <html lang="zh-Hans">, got ${JSON.stringify(zhLang)}`);
    }
    const zhHeading = (
      await page.locator('h1').first().textContent({ timeout: timeoutMs })
    )?.trim();
    if (!zhHeading || !/\p{Script=Han}/u.test(zhHeading)) {
      failures.push(`zh (${zhUrl}): expected Chinese <h1>, got ${JSON.stringify(zhHeading ?? '')}`);
    }

    // 5. Missing page returns real HTTP 404 and renders custom 404 heading
    const missingResponse = await page.goto(missingUrl, { waitUntil: 'load', timeout: timeoutMs });
    if (!missingResponse || missingResponse.status() !== 404) {
      failures.push(
        `404 (${missingUrl}): expected HTTP 404, got ${missingResponse?.status() ?? 'none'}`,
      );
    }
    const missingHeading = (
      await page.locator('h1').first().textContent({ timeout: timeoutMs })
    )?.trim();
    if (!missingHeading || !missingHeading.includes('Page not found')) {
      failures.push(
        `404 (${missingUrl}): expected custom 404 heading containing "Page not found", got ${JSON.stringify(missingHeading ?? '')}`,
      );
    }

    await context.close();
  } finally {
    await browser.close();
  }

  for (const error of consoleErrors) failures.push(`console.error: ${error}`);
  for (const error of pageErrors) failures.push(`pageerror: ${error}`);
  for (const violation of cspViolations) failures.push(`securitypolicyviolation: ${violation}`);

  if (failures.length > 0) {
    throw new Error(
      `Preview browser check failed for ${base.href} (${failures.length} issue${failures.length === 1 ? '' : 's'}):\n- ${failures.join('\n- ')}`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const targetUrl = resolvePreviewUrl();
    await verifyPreviewBrowser(targetUrl);
    console.log(
      `Preview browser check passed: ${targetUrl.href} (home, dark-mode, search-wasm, zh, 404, 0 errors)`,
    );
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
