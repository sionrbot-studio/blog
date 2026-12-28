import { createServer, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createHash } from 'node:crypto';
import { smokeSite, parseSmokeArgs } from '../../scripts/smoke-site.ts';

const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    }),
  );
});

async function serve(handler: (path: string, response: ServerResponse, method: string) => void) {
  const server = createServer((request, response) =>
    handler(request.url ?? '', response, request.method ?? ''),
  );
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP server');
  return `http://127.0.0.1:${address.port}`;
}

const entry = '{"languages":{"fr":{"hash":"fr_1"},"ja":{"hash":"ja_2"}}}\n';
const manifest = {
  codeSha: 'a'.repeat(40),
  contentSha: 'fixture',
  pagefindEntrySha256: createHash('sha256').update(entry).digest('hex'),
};

function healthy(path: string, response: ServerResponse) {
  if (path.includes('__release-smoke-missing-')) {
    response.writeHead(404, { 'Content-Type': 'text/html' }).end('<html>Not found</html>');
  } else if (path.endsWith('pagefind-entry.json')) {
    response.writeHead(200, { 'Cache-Control': 'no-store' }).end(entry);
  } else if (path.endsWith('.pf_meta')) {
    response.end(Buffer.from([0, 255]));
  } else if (path.endsWith('/.well-known/deploy.json')) {
    response.writeHead(200, { 'Cache-Control': 'no-store' }).end(JSON.stringify(manifest));
  } else if (path.endsWith('.css')) {
    response.writeHead(200, { 'Cache-Control': 'public, immutable' }).end('body{}');
  } else if (path.endsWith('.js')) {
    response
      .writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
      .end('export const search = () => [];');
  } else {
    response
      .writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Strict-Transport-Security': 'max-age=100',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "script-src 'wasm-unsafe-eval'",
      })
      .end('<!doctype html><html><link href="/_astro/site.css">Blog</html>');
  }
}

const singleAttempt = {
  timeoutMs: 2_000,
  requestTimeoutMs: 2_000,
  retryDelayMs: 1,
  maxAttempts: 1,
};
const deadlineBound = { timeoutMs: 120, requestTimeoutMs: 40, retryDelayMs: 10 };
// Successful requests need scheduling headroom when the full suite runs in parallel.
const successful = { timeoutMs: 2_000, requestTimeoutMs: 2_000, retryDelayMs: 10 };

describe('deployment GET smoke', () => {
  test.each(['/', '/blog/'])(
    'checks pages, search JS and a missing path under %s using only GET',
    async (base) => {
      const requests: string[] = [];
      const url = await serve((path, response, method) => {
        expect(method).toBe('GET');
        requests.push(path);
        healthy(path, response);
      });
      await smokeSite(`${url}${base}`, successful);
      const missing = requests.filter((path) => path.includes('__release-smoke-missing-'));
      expect(requests.filter((path) => !path.includes('__release-smoke-missing-')).sort()).toEqual(
        [
          base,
          `${base}zh/`,
          `${base}pagefind/pagefind.js`,
          `${base}pagefind/pagefind-entry.json`,
          `${base}pagefind/pagefind.fr_1.pf_meta`,
          `${base}pagefind/pagefind.ja_2.pf_meta`,
        ].sort(),
      );
      expect(requests).toHaveLength(7);
      expect(missing).toEqual([
        expect.stringMatching(new RegExp(`^${base}__release-smoke-missing-`)),
      ]);
    },
  );

  test('retries propagation failures and succeeds within the shared deadline', async () => {
    let attempts = 0;
    const url = await serve((path, response) => {
      if (path === '/' && ++attempts === 1) response.writeHead(503).end('not ready');
      else healthy(path, response);
    });
    await smokeSite(url, successful);
    expect(attempts).toBe(2);
  });

  test.each([
    ['HTML content type', 'text/html', '<!doctype html><html>fallback</html>'],
    ['HTML body mislabeled as JS', 'application/javascript', '<html>fallback</html>'],
    ['empty JS', 'text/javascript', ''],
  ])('rejects %s for the search runtime', async (_name, contentType, body) => {
    const url = await serve((path, response) => {
      if (path.endsWith('.js')) response.writeHead(200, { 'Content-Type': contentType }).end(body);
      else healthy(path, response);
    });
    await expect(smokeSite(url, singleAttempt)).rejects.toThrow('pagefind/pagefind.js');
  });

  test.each([200, 302])('rejects a missing route returning %s', async (status) => {
    const url = await serve((path, response) => {
      if (path.includes('__release-smoke-missing-'))
        response.writeHead(status, { Location: '/' }).end('fallback');
      else healthy(path, response);
    });
    await expect(smokeSite(url, singleAttempt)).rejects.toThrow(`expected 404, got ${status}`);
  });

  test('bounds stalled response bodies and all retries by one deadline', async () => {
    let requests = 0;
    const url = await serve((_path, response) => {
      requests++;
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.write('<html>');
    });
    const started = performance.now();
    await expect(smokeSite(url, deadlineBound)).rejects.toThrow('GET smoke failed');
    expect(performance.now() - started).toBeLessThan(1000);
    expect(requests).toBeGreaterThan(5);
  });

  test('rejects a failed key page even when other resources work', async () => {
    const url = await serve((path, response) => {
      if (path === '/zh/') response.writeHead(500).end('broken');
      else healthy(path, response);
    });
    await expect(smokeSite(url, singleAttempt)).rejects.toThrow('/zh/: expected 200, got 500');
  });
});

describe('Pagefind freshness', () => {
  test('verifies the manifest, raw entry and headers, retrying a missing language', async () => {
    let attempts = 0;
    const url = await serve((path, res) => {
      if (path.endsWith('ja_2.pf_meta') && ++attempts === 1) res.writeHead(404).end();
      else healthy(path, res);
    });
    const args = parseSmokeArgs([
      '--check-headers',
      '--expect-code-sha',
      manifest.codeSha,
      '--expect-content-sha',
      'fixture',
      '--expect-pagefind-entry-sha256',
      manifest.pagefindEntrySha256,
      url,
    ]);
    expect(args.expected).toEqual(manifest);
    await smokeSite(url, { ...args, ...successful });
    expect(attempts).toBe(2);
  });

  test('legacy rollback checks headers and index without fetching a manifest or requiring no-store on legacy pagefind-entry', async () => {
    const paths: string[] = [];
    const url = await serve((path, res) => {
      paths.push(path);
      if (path.endsWith('pagefind-entry.json')) {
        res.writeHead(200, { 'Cache-Control': 'public, max-age=3600' }).end(entry);
      } else {
        healthy(path, res);
      }
    });
    await smokeSite(url, { ...successful, checkHeaders: true });
    expect(paths).not.toContain('/.well-known/deploy.json');
    expect(paths).toContain('/pagefind/pagefind.ja_2.pf_meta');
    expect(paths).toContain('/_astro/site.css');
  });

  test.each(['codeSha', 'contentSha', 'pagefindEntrySha256'])(
    'rejects mismatched %s alone',
    async (key) => {
      const url = await serve(healthy);
      await expect(
        smokeSite(url, { ...singleAttempt, expected: { [key]: 'stale' } }),
      ).rejects.toThrow(key);
    },
  );

  test.each([
    ['pagefind-entry.json', 200, entry.trim(), 'digest differs'],
    ['pagefind-entry.json', 200, '{}', 'languages'],
    ['pagefind-entry.json', 200, '{"languages":{}}', 'languages'],
    ['pagefind-entry.json', 200, '{"languages":[]}', 'languages'],
    ['pagefind-entry.json', 200, 'invalid', 'pagefind-entry.json'],
    ['deploy.json', 404, '', 'deploy.json'],
    ['deploy.json', 200, 'invalid', 'JSON'],
    ['ja_2.pf_meta', 404, '', 'ja_2.pf_meta'],
    ['fr_1.pf_meta', 200, '', 'fr_1.pf_meta'],
  ] as const)('rejects %s status %i body %s', async (path, status, body, error) => {
    const url = await serve((request, res) => {
      if (request.endsWith(path)) res.writeHead(status).end(body);
      else healthy(request, res);
    });
    await expect(
      smokeSite(url, { ...singleAttempt, expected: { contentSha: 'fixture' } }),
    ).rejects.toThrow(error);
  });

  test.each([
    ['pagefind-entry.json', 'public, no-store'],
    ['pagefind-entry.json', 'no-store, max-age=3600'],
    ['pagefind-entry.json', 'max-age=0'],
    ['deploy.json', 'public'],
  ])('rejects %s cache-control %s', async (path, cache) => {
    const url = await serve((request, res) => {
      if (request.endsWith(path))
        res
          .writeHead(200, { 'Cache-Control': cache })
          .end(path === 'deploy.json' ? JSON.stringify(manifest) : entry);
      else healthy(request, res);
    });
    await expect(
      smokeSite(url, { ...singleAttempt, checkHeaders: true, expected: manifest }),
    ).rejects.toThrow('no-store');
  });
});
