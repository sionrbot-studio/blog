import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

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

const reportError = z.object({ message: z.string() });
const appLogEntry = z.object({ level: z.string(), source: z.string(), text: z.string() });
const previewAttempt = z.object({
  error: reportError.optional(),
  appLog: z.array(appLogEntry).optional(),
});
const previewResult = z.object({
  titlePath: z.array(z.string()),
  attempts: z.array(previewAttempt),
});
const previewReport = z.object({
  run: z.object({
    summary: z.object({ selected: z.number(), passed: z.number(), failed: z.number() }),
    errors: z.array(reportError),
    results: z.array(previewResult),
  }),
});

function isUnexpectedResponse(text: string, allowedNotFoundUrls: ReadonlySet<string>): boolean {
  const [method, url, status] = text.split(' ', 3);
  if (!url || !status || !/^[45]\d\d$/.test(status)) return false;
  return method !== 'GET' || status !== '404' || !allowedNotFoundUrls.has(url);
}

export function collectPreviewAppLogFailures(
  report: z.infer<typeof previewReport>,
  allowedNotFoundUrls: ReadonlySet<string>,
): string[] {
  const failures: string[] = [];
  for (const { titlePath, attempts } of report.run.results) {
    for (const { level, source, text } of attempts.flatMap((attempt) => attempt.appLog ?? [])) {
      if (
        level === 'error' ||
        (level === 'warning' &&
          source === 'network' &&
          isUnexpectedResponse(text, allowedNotFoundUrls))
      ) {
        failures.push(`${titlePath.join(' > ')} [${source}]: ${text}`);
      }
    }
  }
  return failures;
}

export async function verifyPreviewBrowser(
  baseUrl: string | URL,
  options: PreviewBrowserOptions = {},
): Promise<void> {
  const base = resolvePreviewUrl([String(baseUrl)], {});
  const output = join('.e2e/runs/latest/preview', randomUUID());
  const reportPath = join(import.meta.dirname, output, 'report.json');
  const cli = join(dirname(createRequire(import.meta.url).resolve('e2e')), 'cli/bin.js');
  const timeout = String(options.timeoutMs ?? 15_000);
  const child = spawn(
    process.execPath,
    [
      cli,
      'run',
      '--config',
      'test/E2E/preview.e2e.config.ts',
      '--action-timeout',
      timeout,
      '--assertion-timeout',
      timeout,
    ],
    {
      cwd: join(import.meta.dirname, '../..'),
      env: {
        ...process.env,
        APP_URL: base.href,
        E2E_PREVIEW_REPORT_DIR: output,
        E2E_PREVIEW_SEARCH_QUERY: options.searchQuery ?? process.env.E2E_PREVIEW_SEARCH_QUERY,
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const [code, signal] = await once(child, 'close');
  const json = await readFile(reportPath, 'utf8').catch((cause: unknown) => {
    throw new Error(
      `e2e exited with ${code ?? signal} for ${base.href} without a readable report at ${reportPath}`,
      { cause },
    );
  });
  const report = previewReport.parse(JSON.parse(json));
  const { summary, results, errors } = report.run;
  const missing = new URL('definitely-missing-preview-check/', base);
  const failures = collectPreviewAppLogFailures(report, new Set([missing.href]));
  if (code !== 0) failures.push(`e2e exited with ${code ?? signal}`);
  if (summary.selected < 6 || summary.failed !== 0 || summary.passed !== summary.selected) {
    failures.push(
      `Expected at least 6 passing checks, got ${summary.passed}/${summary.selected} passed, ${summary.failed} failed`,
    );
  }
  for (const { message } of errors) failures.push(message);
  for (const { titlePath, attempts } of results) {
    for (const { error } of attempts) {
      if (error) failures.push(`${titlePath.join(' > ')}: ${error.message}`);
    }
  }
  if (failures.length) {
    throw new Error(
      `Preview browser check failed for ${base.href} (report: ${reportPath}):\n- ${failures.join('\n- ')}`,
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
