import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vite-plus/test';
import { createFormattedPullRequests, parseReleaseOptions } from '../../scripts/release';

const releasePleaseWorkflow = readFileSync(
  new URL('../../.github/workflows/release-please.yml', import.meta.url),
  'utf8',
);

test('wraps release-please updaters with the formatter before creating the release PR', async () => {
  const updates = ['CHANGELOG.md', 'package.json'].map((path) => ({
    path,
    createIfMissing: false,
    updater: { updateContent: (content?: string) => `updated ${content}` },
  }));
  const scan = vi.fn(async () => [{ updates }]);
  const formatFile = vi.fn((path: string, content: string) => `${path}: ${content}`);
  const manifest = {
    buildPullRequests: scan,
    async createPullRequests() {
      const [prepared] = await this.buildPullRequests();
      return prepared.updates.map(({ updater }) => updater.updateContent('original'));
    },
  };

  await expect(createFormattedPullRequests(manifest, formatFile)).resolves.toEqual([
    'CHANGELOG.md: updated original',
    'package.json: updated original',
  ]);
  expect(scan).toHaveBeenCalledTimes(1);
  expect(formatFile.mock.calls).toEqual([
    ['CHANGELOG.md', 'updated original'],
    ['package.json', 'updated original'],
  ]);
});

test('targets main exclusively and only accepts sync, pr, or check modes', () => {
  expect(parseReleaseOptions(['sync'])).toEqual({ mode: 'sync', targetBranch: 'main' });
  expect(parseReleaseOptions(['pr'])).toEqual({ mode: 'pr', targetBranch: 'main' });
  expect(parseReleaseOptions(['check'])).toEqual({ mode: 'check', targetBranch: 'main' });
  expect(() => parseReleaseOptions([])).toThrow();
  expect(() => parseReleaseOptions(['publish'])).toThrow();
  expect(() => parseReleaseOptions(['sync', 'extra'])).toThrow();
  expect(() => parseReleaseOptions(['check', '--preview-branch', 'promote/batch'])).toThrow();
});

test('release-please.yml runs on main for repository tags and changelog without deploying the site', () => {
  expect(releasePleaseWorkflow).toContain('on:\n  push:\n    branches: [main]');
  expect(releasePleaseWorkflow).toContain('group: release-please-main');
  expect(releasePleaseWorkflow).toContain('ref: main');
  expect(releasePleaseWorkflow).toContain('run: node scripts/release.ts sync');
  expect(releasePleaseWorkflow).toContain('GITHUB_TOKEN: ${{ secrets.RELEASE_TOKEN }}');
  expect(releasePleaseWorkflow).not.toContain('branches: [release]');
  expect(releasePleaseWorkflow).not.toContain('cf deploy');
  expect(releasePleaseWorkflow).not.toContain('CLOUDFLARE_API_TOKEN');
});
