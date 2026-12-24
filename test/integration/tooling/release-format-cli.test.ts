import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Changelog } from 'release-please/build/src/updaters/changelog.js';
import { PackageJson } from 'release-please/build/src/updaters/node/package-json.js';
import { Version } from 'release-please/build/src/version.js';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { createFormattedPullRequests } from '../../../scripts/release';
import { formatReleaseFile } from '../../../scripts/release-format';

const directories: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function noisyLauncher(exitCode?: number, corruptJson = false) {
  const realVp = fileURLToPath(new URL('bin/vp', import.meta.resolve('vite-plus/package.json')));
  const directory = mkdtempSync(join(tmpdir(), 'release-formatter-test-'));
  directories.push(directory);
  // Real child processes reproduce launcher stdout without touching dependencies.
  const script = `#!${process.execPath}
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
console.log('[WARN] launcher dependency diagnostic');
console.log('ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY');
const args = process.argv.slice(2);
if (args[0] === 'exec') args.splice(0, 2);
${corruptJson ? `writeFileSync(args.at(-1), '[WARN] corrupted JSON');\nprocess.exit(0);` : exitCode === undefined ? `const result = spawnSync(process.execPath, [${JSON.stringify(realVp)}, ...args], { stdio: 'inherit' });\nprocess.exit(result.status ?? 1);` : `process.exit(${exitCode});`}
`;
  const launcher = join(directory, 'launcher.mjs');
  writeFileSync(launcher, script);
  return launcher;
}

test('keeps successful launcher diagnostics out of JSON and Markdown updates', () => {
  const launcher = noisyLauncher();
  expect(formatReleaseFile('package.json', '{"name":"example","version":"1.8.4"}', launcher)).toBe(
    '{\n  "name": "example",\n  "version": "1.8.4"\n}\n',
  );
  expect(formatReleaseFile('.release-please-manifest.json', '{".":"1.8.4"}', launcher)).toBe(
    '{ ".": "1.8.4" }\n',
  );
  expect(formatReleaseFile('CHANGELOG.md', '# Changelog\n\n\n* repair release\n', launcher)).toBe(
    '# Changelog\n\n- repair release\n',
  );
});

test('rejects invalid JSON instead of returning an apparently successful update', () => {
  expect(() => formatReleaseFile('package.json', '{broken')).toThrow(/format release update/);
});

test('rejects invalid JSON output even when the formatter exits successfully', () => {
  const launcher = noisyLauncher(undefined, true);
  expect(() => formatReleaseFile('package.json', '{"version":"1.8.4"}', launcher)).toThrow(
    /format release update/,
  );
});

test('rejects a failed formatter even when it prints stdout', () => {
  const launcher = noisyLauncher(2);
  expect(() => formatReleaseFile('CHANGELOG.md', '# Changelog\n', launcher)).toThrow(
    /format release update/,
  );
});

test('formats with the installed project tool when no global vp is on PATH', () => {
  vi.stubEnv('PATH', '/usr/bin:/bin');
  expect(formatReleaseFile('package.json', '{"version":"1.8.4"}')).toBe(
    '{\n  "version": "1.8.4"\n}\n',
  );
});

test('formats real release-please updates before creating the release PR', async () => {
  const version = Version.parse('1.5.0');
  const updates = [
    {
      path: 'CHANGELOG.md',
      createIfMissing: true,
      updater: new Changelog({ version, changelogEntry: '## 1.5.0\n\n\n* add bilingual routes' }),
    },
    { path: 'package.json', createIfMissing: false, updater: new PackageJson({ version }) },
  ];
  const scan = vi.fn(async () => [{ updates }]);
  const manifest = {
    buildPullRequests: scan,
    async createPullRequests() {
      const [prepared] = await this.buildPullRequests();
      const changelog = prepared.updates[0].updater.updateContent('# Changelog\n');
      const pkg = prepared.updates[1].updater.updateContent('{"name":"example","version":"1.4.1"}');
      expect(changelog).toContain('\n- add bilingual routes\n');
      expect(changelog).not.toContain('\n\n\n');
      expect(pkg).toBe('{\n  "name": "example",\n  "version": "1.5.0"\n}\n');
    },
  };
  await createFormattedPullRequests(manifest);
  expect(scan).toHaveBeenCalledTimes(1);
});
