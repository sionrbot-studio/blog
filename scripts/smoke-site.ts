import { parseArgs } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

interface Expectations {
  codeSha?: string;
  contentSha?: string;
  pagefindEntrySha256?: string;
}

export interface SmokeOptions {
  timeoutMs?: number;
  requestTimeoutMs?: number;
  retryDelayMs?: number;
  maxAttempts?: number;
  checkHeaders?: boolean;
  expected?: Expectations;
}

export function parseSmokeArgs(argv: readonly string[]) {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      'check-headers': { type: 'boolean', default: false },
      'expect-code-sha': { type: 'string' },
      'expect-content-sha': { type: 'string' },
      'expect-pagefind-entry-sha256': { type: 'string' },
    },
  });
  const [url] = positionals;
  if (positionals.length !== 1 || !url) throw new Error('Expected one site URL');
  const expected = {
    codeSha: values['expect-code-sha'],
    contentSha: values['expect-content-sha'],
    pagefindEntrySha256: values['expect-pagefind-entry-sha256'],
  };
  return { url, checkHeaders: values['check-headers'], expected };
}

function requireNoStore(headers: Headers, path: string) {
  const cache = headers.get('cache-control') ?? '';
  const directives = cache
    .toLowerCase()
    .split(',')
    .map((value) => value.trim());
  if (
    !directives.includes('no-store') ||
    directives.includes('public') ||
    directives.some((value) => /^max-age\s*=\s*3600$/.test(value))
  ) {
    throw new Error(`${path}: expected no-store cache-control, got ${cache}`);
  }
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
  const maxAttempts = options.maxAttempts;
  const checkHeaders = options.checkHeaders ?? false;
  for (const value of [timeoutMs, requestTimeoutMs, retryDelayMs]) {
    if (!Number.isSafeInteger(value) || value <= 0)
      throw new Error('Smoke timeouts must be positive integers');
  }
  if (maxAttempts !== undefined && (!Number.isSafeInteger(maxAttempts) || maxAttempts <= 0)) {
    throw new Error('Smoke maxAttempts must be a positive integer');
  }
  const checks = [
    { path: '', kind: 'html' },
    { path: 'zh/', kind: 'html' },
    { path: 'pagefind/pagefind-entry.json', kind: 'index' },
    { path: 'pagefind/pagefind.js', kind: 'js' },
    { path: `__release-smoke-missing-${randomUUID()}/`, kind: 'missing' },
  ] as const;
  const deadline = performance.now() + timeoutMs;
  async function get(path: string, status = 200) {
    const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
    const url = new URL(path, base);
    const response = await fetch(url, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(Math.min(requestTimeoutMs, remaining)),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    if (response.status !== status)
      throw new Error(`${url.pathname}: expected ${status}, got ${response.status}`);
    return { bytes, headers: response.headers };
  }

  async function checkIndex(bytes: Buffer, headers: Headers) {
    const languages = JSON.parse(bytes.toString())?.languages;
    if (
      !languages ||
      typeof languages !== 'object' ||
      Array.isArray(languages) ||
      !Object.keys(languages).length
    )
      throw new Error('Expected non-empty Pagefind languages map');
    const expected = Object.entries(options.expected ?? {}).filter(
      ([, value]) => value !== undefined,
    );
    if (expected.length) {
      if (checkHeaders) requireNoStore(headers, 'pagefind-entry.json');
      const deploy = await get('.well-known/deploy.json');
      if (checkHeaders) requireNoStore(deploy.headers, 'deploy.json');
      const manifest = JSON.parse(deploy.bytes.toString());
      for (const [key, value] of expected) {
        if (manifest?.[key] !== value)
          throw new Error(`deploy.json: expected ${key}=${value}, got ${manifest?.[key]}`);
      }
      if (manifest.pagefindEntrySha256 !== createHash('sha256').update(bytes).digest('hex'))
        throw new Error('Pagefind entry digest differs from deploy.json');
    }
    for (const language of Object.values(languages)) {
      if (
        !language ||
        typeof language !== 'object' ||
        !('hash' in language) ||
        typeof language.hash !== 'string' ||
        !/^[a-z0-9_-]+$/i.test(language.hash)
      )
        throw new Error('Invalid Pagefind language hash');
      const path = `pagefind/pagefind.${language.hash}.pf_meta`;
      const meta = await get(path);
      if (!meta.bytes.length || meta.headers.get('content-type')?.startsWith('text/html'))
        throw new Error(`${path}: expected non-empty binary metadata`);
    }
  }

  const observedFailures = new Set<string>();
  let attempts = 0;
  do {
    attempts += 1;
    const results = await Promise.all(
      checks.map(async ({ path, kind }) => {
        try {
          const { bytes, headers } = await get(path, kind === 'missing' ? 404 : 200);
          if (kind === 'missing') return null;
          if (kind === 'index') {
            await checkIndex(bytes, headers);
            return null;
          }
          const body = bytes.toString();
          const contentType = headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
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
            validateSecurityHeaders(headers);
            const assetPath = discoverAstroAssetPath(body);
            if (!assetPath) {
              throw new Error(
                'could not discover /_astro/*.css or /_astro/*.js asset from root HTML',
              );
            }
            const asset = await get(assetPath);
            const cache = asset.headers.get('cache-control') ?? '';
            if (!cache.toLowerCase().includes('immutable'))
              throw new Error(`${assetPath}: expected immutable cache-control, got ${cache}`);
          }
          return null;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return message.startsWith('/') ? message : `${path || '/'}: ${message}`;
        }
      }),
    );
    const failures = results.filter((result): result is string => result !== null);
    if (!failures.length) return;
    for (const failure of failures) observedFailures.add(failure);
    if (maxAttempts !== undefined && attempts >= maxAttempts) break;
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    await delay(Math.min(retryDelayMs, remaining));
  } while (performance.now() < deadline);
  throw new Error(
    `GET smoke failed for ${base.href} within ${timeoutMs}ms; observed failures:\n${[...observedFailures].join('\n')}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const parsed = parseSmokeArgs(process.argv.slice(2));
    await smokeSite(parsed.url, parsed);
    console.log(`GET smoke${parsed.checkHeaders ? ' (+headers)' : ''} passed: ${parsed.url}`);
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
