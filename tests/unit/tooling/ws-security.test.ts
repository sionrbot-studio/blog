import { createRequire } from 'node:module';
import { describe, expect, test } from 'vite-plus/test';

const rootRequire = createRequire(import.meta.url);
const wranglerRequire = createRequire(rootRequire.resolve('wrangler/package.json'));
const cfRequire = createRequire(rootRequire.resolve('cf/package.json'));
const vitePlusRequire = createRequire(rootRequire.resolve('vite-plus/package.json'));

const consumers = [
  ['wrangler -> miniflare', createRequire(wranglerRequire.resolve('miniflare/package.json'))],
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

  test('resolves the reviewed safe version on this dependency edge', () => {
    expect(consumerRequire('ws/package.json').version).toBe('8.23.1');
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
