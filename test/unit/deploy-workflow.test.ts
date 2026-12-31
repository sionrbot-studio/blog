import { readFileSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';
import { parse } from 'yaml';
import { shouldDeploy } from '../../scripts/deploy-classify.mjs';

const before = 'a'.repeat(40);
const sha = 'b'.repeat(40);

test('skips only known non-runtime paths', () => {
  expect(
    shouldDeploy(
      before,
      sha,
      () => 'README.md\0docs/a\nb.md\0test/unit/a.ts\0.github/workflows/ci.yml\0',
    ),
  ).toBe(false);
});

test.each(['.github/workflows/update-toolchain.yml', 'scripts/update-toolchain.ts'])(
  'skips deployment for %s',
  (path) => expect(shouldDeploy(before, sha, () => `${path}\0`)).toBe(false),
);

test.each(['unknown.md', '.github/workflows/deploy-site.yml'])(
  'deploys mixed changes including %s',
  (path) => {
    expect(shouldDeploy(before, sha, () => `README.md\0${path}\0`)).toBe(true);
  },
);

test.each(['invalid', '0'.repeat(40)])('deploys with invalid before SHA %s', (base) => {
  expect(shouldDeploy(base, sha, () => 'README.md\0')).toBe(true);
});

test('deploys on empty, incomplete or failed diffs', () => {
  expect(shouldDeploy(before, sha, () => '')).toBe(true);
  expect(shouldDeploy(before, sha, () => 'README.md')).toBe(true);
  expect(
    shouldDeploy(before, sha, () => {
      throw new Error('missing commit');
    }),
  ).toBe(true);
});

const deploy = parse(readFileSync('.github/workflows/deploy-site.yml', 'utf8'));
const rollback = parse(readFileSync('.github/workflows/rollback.yml', 'utf8'));

test('production deploy and rollback share a serialized release-production concurrency group', () => {
  for (const job of [deploy.jobs.deploy_workers, rollback.jobs.rollback]) {
    expect(job.concurrency).toEqual({ group: 'release-production', 'cancel-in-progress': false });
  }
});
