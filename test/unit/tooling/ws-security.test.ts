import { createRequire } from 'node:module';
import { describe, expect, test } from 'vite-plus/test';
import { isAtLeastVersion } from '../../support/stable-semver';

const rootRequire = createRequire(import.meta.url);
const cfRequire = createRequire(rootRequire.resolve('cf/package.json'));
const vitePlusRequire = createRequire(rootRequire.resolve('vite-plus/package.json'));

const consumers = [
  ['cf -> miniflare', createRequire(cfRequire.resolve('miniflare/package.json'))],
  ['@vitest/browser', createRequire(vitePlusRequire.resolve('@vitest/browser/package.json'))],
] as const;

type WsServer = {
  options: { autoPong?: boolean; maxPendingAutoPongs?: number };
  close: () => void;
};
type WsModule = {
  WebSocketServer: new (options?: { noServer?: boolean; maxPendingAutoPongs?: number }) => WsServer;
};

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
