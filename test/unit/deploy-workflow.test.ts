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

test.each(['.github/PULL_REQUEST_TEMPLATE.md', 'scripts/check-commit-msg.ts'])(
  'skips changes to %s',
  (path) => {
    expect(shouldDeploy(before, sha, () => `${path}\0`)).toBe(false);
  },
);

test.each([
  'unknown.md',
  'src/content/post.md',
  'public/image.png',
  'patches/package.patch',
  'vite.config.ts',
  'astro.config.mjs',
  'cloudflare.config.ts',
  'tsconfig.json',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'scripts/content.ts',
  '.github/workflows/deploy-site.yml',
  '.github/workflows/new.yml',
])('deploys mixed changes including %s', (path) => {
  expect(shouldDeploy(before, sha, () => `README.md\0${path}\0`)).toBe(true);
});

test.each([undefined, '', 'invalid', '0'.repeat(40)])(
  'deploys with invalid before SHA %s',
  (base) => {
    expect(shouldDeploy(base, sha, () => 'README.md\0')).toBe(true);
  },
);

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

test('only eligible production jobs compete with pending deployments and rollbacks', () => {
  expect(deploy.on.push).toEqual({ branches: ['main'] });
  expect(deploy).not.toHaveProperty('concurrency');
  expect(rollback).not.toHaveProperty('concurrency');
  expect(deploy.jobs.resolve).not.toHaveProperty('concurrency');
  expect(deploy.jobs.build_site).not.toHaveProperty('concurrency');
  for (const job of [deploy.jobs.build_site, deploy.jobs.deploy_workers]) {
    expect(job.if).toBe("needs.resolve.outputs.should-deploy == 'true'");
  }
  for (const job of [deploy.jobs.deploy_workers, rollback.jobs.rollback]) {
    expect(job.concurrency).toEqual({ group: 'release-production', 'cancel-in-progress': false });
  }
});
