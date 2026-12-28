import { setTimeout as delay } from 'node:timers/promises';
import type { BuildFixture } from './build-fixture.ts';

export function startDev(fixture: BuildFixture, base = '/') {
  return startAstroServer(fixture, 'dev', base);
}

export function startPreview(fixture: BuildFixture, base: string) {
  return startAstroServer(fixture, 'preview', `${base}/`);
}

/** Wait for HTTP readiness on the OS-assigned port after Astro announces it. */
async function startAstroServer(fixture: BuildFixture, command: 'dev' | 'preview', base: string) {
  const process = fixture.startProcess(
    [command, '--host', '127.0.0.1', '--port', '0'],
    `${command}.log`,
  );
  const timeout = command === 'dev' ? 60_000 : 30_000;
  const deadline = Date.now() + timeout;
  try {
    while (Date.now() < deadline) {
      if (process.closed) {
        await process.result;
        throw new Error(
          `${command} server exited before ready:\n${process.stdout}\n${process.stderr}`,
        );
      }
      const url = process.stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) {
        try {
          const response = await fetch(`${url}${base}`, { signal: AbortSignal.timeout(2_000) });
          if (response.ok) return { url, stop: process.stop };
        } catch {
          // The port may be announced before the initial content sync finishes.
        }
      }
      await delay(100);
    }
    throw new Error(
      `${command} server not ready after ${timeout / 1000} seconds; see ${fixture.reportDir}`,
    );
  } catch (error) {
    await process.stop();
    throw error;
  }
}
