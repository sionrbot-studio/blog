import { readFileSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';
import {
  parseBrowserArgs,
  resolveLockedPlaywrightVersion,
} from '../../scripts/verify-ci-browsers.ts';

test('resolves the locked playwright-core semver', () => {
  const lockfile = readFileSync(new URL('../../pnpm-lock.yaml', import.meta.url), 'utf8');
  expect(resolveLockedPlaywrightVersion(lockfile)).toMatch(/^\d+\.\d+\.\d+$/u);
});

test.each([
  { args: [], needsChromium: true, needsWebKit: true, checkLaunch: false },
  {
    args: ['--target', 'desktop,narrow'],
    needsChromium: true,
    needsWebKit: false,
    checkLaunch: false,
  },
  {
    args: ['--target', 'webkit', '--check-launch'],
    needsChromium: false,
    needsWebKit: true,
    checkLaunch: true,
  },
  { args: ['--target', 'all'], needsChromium: true, needsWebKit: true, checkLaunch: false },
])('selects host browsers for --from-lockfile $args', ({ args, ...expected }) => {
  expect(parseBrowserArgs(['host', '--from-lockfile', ...args])).toEqual(expected);
});

test.each([
  ['version --from-lockfile', 'Usage'],
  ['host --from-lockfile extra', 'Usage'],
  ['host', '--from-lockfile'],
  ['host --from-lockfile --expected 1.0.0', '--expected'],
  ['host --from-lockfile --lock-expected 1.0.0', '--lock-expected'],
  ['host --from-lockfile --unknown', '--unknown'],
  ['host --from-lockfile --target', '--target'],
])('rejects invalid browser arguments %s', (args, diagnostic) => {
  expect(() => parseBrowserArgs(args.split(' '))).toThrow(diagnostic);
});
