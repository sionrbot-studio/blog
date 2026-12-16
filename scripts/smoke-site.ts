import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export interface SmokeOptions {
  timeoutMs?: number;
  requestTimeoutMs?: number;
  retryDelayMs?: number;
  checkHeaders?: boolean;
}

export interface ParsedSmokeArgs {
  url: string;
  checkHeaders: boolean;
}

export function parseSmokeArgs(argv: readonly string[]): ParsedSmokeArgs {
  let checkHeaders = false;
  const positionals: string[] = [];
  for (const arg of argv) {
    if (arg === '--check-headers') {
      checkHeaders = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unsupported option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  if (positionals.length !== 1 || !positionals[0]) {
    throw new Error('Usage: node scripts/smoke-site.ts [--check-headers] <site-url>');
  }
  return { url: positionals[0], checkHeaders };
}

export function validateSecurityHeaders(headers: Headers): void {
  const hsts = headers.get('strict-transport-security')?.trim() ?? '';
  if (!hsts || !/max-age=\d+/i.test(hsts)) {
    throw new Error(
      `missing or invalid strict-transport-security header (got ${JSON.stringify(hsts)})`,
    );
  }
  const contentTypeOptions = headers.get('x-content-type-options')?.trim().toLowerCase() ?? '';
  if (contentTypeOptions !== 'nosniff') {
    throw new Error(
      `expected x-content-type-options: nosniff, got ${JSON.stringify(headers.get('x-content-type-options'))}`,
    );
  }
  const frameOptions = headers.get('x-frame-options')?.trim().toUpperCase() ?? '';
  if (frameOptions !== 'DENY') {
    throw new Error(
      `expected x-frame-options: DENY, got ${JSON.stringify(headers.get('x-frame-options'))}`,
    );
  }
  const csp = headers.get('content-security-policy')?.trim() ?? '';
  if (!csp || !csp.includes('wasm-unsafe-eval')) {
    throw new Error(
      `expected content-security-policy containing wasm-unsafe-eval, got ${JSON.stringify(csp)}`,
    );
  }
}

export function discoverAstroAssetPath(html: string): string | null {
  const match = /(?:href|src)=["']([^"'?#]*\/_astro\/[^"'?#]+\.(?:css|js))(?:\?[^"']*)?["']/i.exec(
    html,
  );
  return match?.[1] ?? null;
}

/** A hosting check: GET only, with one deadline shared by all propagation retries. */
export async function smokeSite(baseUrl: string, options: SmokeOptions = {}): Promise<void> {
  const base = new URL(baseUrl);
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.search ||
    base.hash ||
    base.username ||
    base.password
  ) {
    throw new Error(
      'Smoke URL must be an HTTP(S) site root without credentials, query or fragment',
    );
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const timeoutMs = options.timeoutMs ?? 120_000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
  const retryDelayMs = options.retryDelayMs ?? 5_000;
  const checkHeaders = options.checkHeaders ?? false;
  for (const value of [timeoutMs, requestTimeoutMs, retryDelayMs]) {
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new Error('Smoke timeouts must be positive integers');
  }
  const checks = [
    { path: '', kind: 'html' },
    { path: 'zh/', kind: 'html' },
    { path: 'pagefind/pagefind.js', kind: 'js' },
    { path: `__release-smoke-missing-${randomUUID()}/`, kind: 'missing' },
  ] as const;
  const deadline = performance.now() + timeoutMs;
  const observedFailures = new Set<string>();
  do {
    const results = await Promise.all(
      checks.map(async ({ path, kind }) => {
        const url = new URL(path, base);
        try {
          const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
          const response = await fetch(url, {
            method: 'GET',
            redirect: 'manual',
            cache: 'no-store',
            signal: AbortSignal.timeout(Math.min(requestTimeoutMs, remaining)),
          });
          const body = await response.text();
          const expectedStatus = kind === 'missing' ? 404 : 200;
          if (response.status !== expectedStatus)
            throw new Error(`expected ${expectedStatus}, got ${response.status}`);
          if (kind === 'missing') return null;
          const contentType = response.headers
            .get('content-type')
            ?.split(';')[0]
            ?.trim()
            .toLowerCase();
          if (!body.trim()) throw new Error('empty response body');
          if (kind === 'html' && contentType !== 'text/html')
            throw new Error(`expected HTML, got ${contentType}`);
          if (
            kind === 'js' &&
            (!['text/javascript', 'application/javascript'].includes(contentType ?? '') ||
              /<(?:!doctype\s+html|html|head|body)\b/i.test(body))
          ) {
            throw new Error(`expected JavaScript without HTML fallback, got ${contentType}`);
          }
          if (checkHeaders && path === '') {
            validateSecurityHeaders(response.headers);
            const assetPath = discoverAstroAssetPath(body);
            if (!assetPath) {
              throw new Error(
                'could not discover /_astro/*.css or /_astro/*.js asset from root HTML',
              );
            }
            const assetUrl = new URL(assetPath, base);
            const assetRemaining = Math.max(1, Math.ceil(deadline - performance.now()));
            const assetResponse = await fetch(assetUrl, {
              method: 'GET',
              redirect: 'manual',
              cache: 'no-store',
              signal: AbortSignal.timeout(Math.min(requestTimeoutMs, assetRemaining)),
            });
            await assetResponse.text();
            if (assetResponse.status !== 200) {
              throw new Error(`${assetUrl.pathname}: expected 200, got ${assetResponse.status}`);
            }
            const cacheControl = assetResponse.headers.get('cache-control')?.toLowerCase() ?? '';
            if (!cacheControl.includes('immutable')) {
              throw new Error(
                `${assetUrl.pathname}: expected immutable cache-control, got ${JSON.stringify(assetResponse.headers.get('cache-control'))}`,
              );
            }
          }
          return null;
        } catch (error) {
          return `${url.href}: ${error instanceof Error ? error.message : String(error)}`;
        }
      }),
    );
    const failures = results.filter((result): result is string => result !== null);
    if (!failures.length) return;
    for (const failure of failures) observedFailures.add(failure);
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    await delay(Math.min(retryDelayMs, remaining));
  } while (performance.now() < deadline);
  throw new Error(
    `GET smoke failed for ${base.href} within ${timeoutMs}ms; observed failures:\n${[...observedFailures].join('\n')}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let parsed: ParsedSmokeArgs;
  try {
    parsed = parseSmokeArgs(process.argv.slice(2));
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    parsed = { url: '', checkHeaders: false };
  }
  if (parsed.url) {
    smokeSite(parsed.url, { checkHeaders: parsed.checkHeaders })
      .then(() =>
        console.log(`GET smoke${parsed.checkHeaders ? ' (+headers)' : ''} passed: ${parsed.url}`),
      )
      .catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      });
  }
}
