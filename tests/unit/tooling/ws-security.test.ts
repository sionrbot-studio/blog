import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vite-plus/test';

const rootRequire = createRequire(import.meta.url);
const cfRequire = createRequire(rootRequire.resolve('cf/package.json'));
const vitePluginRequire = createRequire(
  realpathSync(
    fileURLToPath(
      new URL(
        '../../../workers/contact/node_modules/@cloudflare/vite-plugin/package.json',
        import.meta.url,
      ),
    ),
  ),
);
const vitePlusRequire = createRequire(rootRequire.resolve('vite-plus/package.json'));

const consumers = [
  ['cf -> miniflare', createRequire(cfRequire.resolve('miniflare/package.json'))],
  ['@cloudflare/vite-plugin', vitePluginRequire],
  [
    '@cloudflare/vite-plugin -> miniflare',
    createRequire(vitePluginRequire.resolve('miniflare/package.json')),
  ],
  ['@vitest/browser', createRequire(vitePlusRequire.resolve('@vitest/browser/package.json'))],
] as const;

type WsServer = {
  options: { autoPong?: boolean; maxPendingAutoPongs?: number };
  close: () => void;
};
type WsModule = {
  WebSocketServer: new (options?: { noServer?: boolean; maxPendingAutoPongs?: number }) => WsServer;
};

function parseStableSemver(version: string): readonly [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) throw new Error(`Expected stable semver, got ${version}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isAtLeastVersion(version: string, minimum: readonly [number, number, number]): boolean {
  const [major, minor, patch] = parseStableSemver(version);
  const [minMajor, minMinor, minPatch] = minimum;
  if (major !== minMajor) return major > minMajor;
  if (minor !== minMinor) return minor > minMinor;
  return patch >= minPatch;
}

describe.each(consumers)('ws used by %s', (_name, consumerRequire) => {
  const { WebSocketServer } = consumerRequire('ws') as WsModule;

  test('resolves a patched version on this dependency edge (>= 8.23.1)', () => {
    const version = consumerRequire('ws/package.json').version as string;
    expect(isAtLeastVersion(version, [8, 23, 1]), `ws@${version} must be >= 8.23.1`).toBe(true);
  });

  test('bounds automatic pong responses by default (GHSA-37g9-w4hg-h9qr)', () => {
    const server = new WebSocketServer({ noServer: true });
    try {
      expect(server.options.autoPong).toBe(true);
      expect(server.options.maxPendingAutoPongs).toBe(60);
    } finally {
      server.close();
    }
  });
});
