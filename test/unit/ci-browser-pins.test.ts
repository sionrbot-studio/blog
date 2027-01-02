import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from 'vite-plus/test';
import {
  parseBrowserArgs,
  resolveLockedPlaywrightVersion,
} from '../../scripts/verify-ci-browsers.ts';

test('resolves the locked playwright-core semver', () => {
  const lockfile = readFileSync(new URL('../../pnpm-lock.yaml', import.meta.url), 'utf8');
  const web = createRequire(createRequire(import.meta.url).resolve('@e2e-dev/web'));
  expect(resolveLockedPlaywrightVersion(lockfile)).toBe(
    web('playwright-core/package.json').version,
  );
});

const lockfile = `
importers:
  .:
    devDependencies:
      '@e2e-dev/web':
        specifier: 0.17.2
        version: 0.17.2(e2e@1.0.0)
snapshots:
  '@e2e-dev/web@0.17.2(e2e@1.0.0)':
    dependencies:
      e2e: 1.0.0
      playwright-core: 1.65.1
  '@e2e-dev/web@0.17.2(e2e@2.0.0)':
    dependencies:
      playwright-core: 1.99.0
`;

test.each(['devDependencies', 'dependencies'])('follows the exact root %s snapshot', (section) => {
  expect(resolveLockedPlaywrightVersion(lockfile.replace('devDependencies', section))).toBe(
    '1.65.1',
  );
});

test.each([
  ['importers: [', /invalid YAML/i],
  [lockfile.replace('  .:', '  other:'), /@e2e-dev\/web.*importer/],
  [lockfile.replace('version: 0.17.2', 'version: 0.17.3'), /snapshot.*@e2e-dev\/web@0.17.3/],
  [lockfile.replace('playwright-core: 1.65.1', ''), /playwright-core/],
  [lockfile.replace('1.65.1', '1.65.1-beta.1'), /playwright-core/],
  [lockfile.replace('1.65.1', '^1.65.1'), /playwright-core/],
])('rejects malformed or unrelated lockfile data %#', (text, error) => {
  expect(() => resolveLockedPlaywrightVersion(text)).toThrow(error);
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
])('selects host browsers for --from-lockfile $args', ({ args, ...expected }) => {
  expect(parseBrowserArgs(['host', '--from-lockfile', ...args])).toEqual(expected);
});

test.each([
  ['version --from-lockfile', 'Usage'],
  ['host --from-lockfile extra', 'Usage'],
  ['host', '--from-lockfile'],
])('rejects invalid browser arguments %s', (args, diagnostic) => {
  expect(() => parseBrowserArgs(args.split(' '))).toThrow(diagnostic);
});
