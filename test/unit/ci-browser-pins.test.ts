import { readFileSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';
import { resolveLockedPlaywrightVersion } from '../../scripts/verify-ci-browsers.ts';

test('resolves the locked playwright-core semver', () => {
  const lockfile = readFileSync(new URL('../../pnpm-lock.yaml', import.meta.url), 'utf8');
  expect(resolveLockedPlaywrightVersion(lockfile)).toMatch(/^\d+\.\d+\.\d+$/u);
});
