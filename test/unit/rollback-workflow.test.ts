import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vite-plus/test';
import {
  buildDeploymentsVersionsArg,
  executeRollback,
  isUuid,
  parseActiveDeploymentVersion,
  parseRollbackArgs,
  parseVersionsList,
  resolveWorkerVersionId,
  type RollbackRunner,
  type WorkerVersion,
} from '../../scripts/rollback-workers';

const rollbackWorkflow = readFileSync(
  new URL('../../.github/workflows/rollback.yml', import.meta.url),
  'utf8',
);

const SETUP_VP_REF = 'voidzero-dev/setup-vp@12ac3887d08942687c0a9b09c59b320aacd7bf11';

describe('rollback.yml workflow contract', () => {
  test('shares release-production concurrency, accepts required workflow_dispatch inputs, and uses setup-vp', () => {
    expect(rollbackWorkflow).toContain('on:\n  workflow_dispatch:\n    inputs:');
    expect(rollbackWorkflow).toMatch(/version_ref:\n[\s\S]*?required: true\n\s+type: string/u);
    expect(rollbackWorkflow).toMatch(/reason:\n[\s\S]*?required: true\n\s+type: string/u);
    expect(rollbackWorkflow).toContain(
      'concurrency:\n  group: release-production\n  cancel-in-progress: false',
    );
    expect(rollbackWorkflow).toContain(
      'environment:\n      name: cloudflare-workers\n      url: https://sionrbot.xyz/',
    );
    expect(rollbackWorkflow).toContain('runs-on: ubuntu-24.04');
    expect(rollbackWorkflow).toContain(`uses: ${SETUP_VP_REF}`);
  });

  test('promotes only existing versions and records the reason without requiring a manifest', () => {
    expect(rollbackWorkflow).toContain('node scripts/rollback-workers.ts');
    expect(rollbackWorkflow).toContain('--worker sionrbot-blog');
    expect(rollbackWorkflow).toContain('--version-ref "$VERSION_REF"');
    expect(rollbackWorkflow).not.toMatch(/content_ref|--reason|--expect-|cf deploy|vp run .*build/);
    expect(rollbackWorkflow).toContain('Reason: ${REASON}');
    expect(rollbackWorkflow).toContain(
      'run: node scripts/smoke-site.ts --check-headers https://sionrbot.xyz/',
    );
    expect(rollbackWorkflow).toContain('if: ${{ always() }}');
    expect(rollbackWorkflow).toContain('>> "$GITHUB_STEP_SUMMARY"');
  });
});

describe('rollback-workers.ts helpers', () => {
  const uuidA = '11111111-2222-3333-4444-555555555555';
  const uuidB = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  test('isUuid recognizes valid UUIDs and rejects Git tags or malformed values', () => {
    expect(isUuid(uuidA)).toBe(true);
    expect(isUuid(`  ${uuidB.toUpperCase()}  `)).toBe(true);
    expect(isUuid('v1.12.0')).toBe(false);
    expect(isUuid('content-abc1234')).toBe(false);
    expect(isUuid('11111111-2222-3333-4444-55555555555z')).toBe(false);
  });

  test('parseRollbackArgs validates required flags and rejects unsafe or missing values', () => {
    const args = ['--worker', 'sionrbot-blog'];
    expect(parseRollbackArgs([...args, '--version-ref', uuidA])).toEqual({
      worker: 'sionrbot-blog',
      versionRef: uuidA,
    });
    expect(() => parseRollbackArgs(['--worker', '', '--version-ref', uuidA])).toThrow(
      'Invalid --worker',
    );
    expect(() => parseRollbackArgs([...args, '--version-ref', '../bad'])).toThrow(
      'Invalid --version-ref',
    );
    expect(() => parseRollbackArgs([...args, '--version-ref', uuidA, '--reason', 'bad'])).toThrow();
    expect(() =>
      parseRollbackArgs([...args, '--capture-previous', '--version-ref', uuidA]),
    ).toThrow();
  });

  test('captures only the first active deployment with one UUID serving all traffic', () => {
    const active = { version_id: uuidA, percentage: 100 };
    const history = [{ versions: [active] }, { versions: [{ ...active, version_id: uuidB }] }];
    for (const payload of [
      history,
      { deployments: history },
      { result: { deployments: history } },
    ]) {
      expect(parseActiveDeploymentVersion(JSON.stringify(payload))).toEqual({
        status: 'captured',
        versionId: uuidA,
      });
    }
    expect(parseActiveDeploymentVersion('[]')).toEqual({ status: 'empty history' });
    expect(parseActiveDeploymentVersion('invalid')).toEqual({ status: 'unexpected response' });
    for (const versions of [
      [],
      [null],
      [{ ...active, version_id: 'bad' }],
      [{ ...active, percentage: 99 }],
      [{ ...active, percentage: '100' }],
    ]) {
      expect(parseActiveDeploymentVersion(JSON.stringify([{ versions }, ...history]))).toEqual({
        status: 'unexpected response',
      });
    }
    expect(
      parseActiveDeploymentVersion(JSON.stringify([{ versions: [active, active] }, ...history])),
    ).toEqual({ status: 'split traffic' });
  });

  test('parseVersionsList handles array and wrapped API payloads', () => {
    const sample: WorkerVersion[] = [{ id: uuidA, annotations: { 'workers/tag': 'v1.12.0' } }];
    expect(parseVersionsList(JSON.stringify(sample))).toEqual(sample);
    expect(parseVersionsList(JSON.stringify({ result: sample }))).toEqual(sample);
    expect(parseVersionsList(JSON.stringify({ result: { items: sample } }))).toEqual(sample);
    expect(() => parseVersionsList(JSON.stringify({ unexpected: true }))).toThrow(
      'Unexpected JSON structure',
    );
  });

  test('resolveWorkerVersionId returns UUID directly, picks newest matching tag, or returns null', () => {
    const versions: WorkerVersion[] = [
      {
        id: uuidA,
        created_on: '2026-12-01T00:00:00Z',
        annotations: { 'workers/tag': 'v1.12.0' },
      },
      {
        version_id: uuidB,
        metadata: {
          created_on: '2026-12-10T00:00:00Z',
          annotations: { 'workers/tag': 'v1.12.0' },
        },
      },
    ];

    expect(resolveWorkerVersionId([], uuidA)).toBe(uuidA);
    expect(resolveWorkerVersionId(versions, 'v1.12.0')).toBe(uuidB);
    expect(resolveWorkerVersionId(versions, 'v1.11.0')).toBeNull();
  });

  test('buildDeploymentsVersionsArg serializes 100% percentage payload and rejects non-UUIDs', () => {
    expect(JSON.parse(buildDeploymentsVersionsArg(uuidA))).toEqual([
      { version_id: uuidA, percentage: 100 },
    ]);
    expect(() => buildDeploymentsVersionsArg('v1.12.0')).toThrow('Expected a Worker version UUID');
  });

  test('UUIDs skip lookup and tags stop at a short page', () => {
    const listVersions = vi.fn<RollbackRunner['listVersions']>((_, page, size) =>
      page === 1
        ? Array(size).fill({})
        : [{ id: uuidB, annotations: { 'workers/tag': 'site-tag' } }],
    );
    const deployVersion = vi.fn<RollbackRunner['deployVersion']>();
    const runner = { listVersions, deployVersion };
    const worker = 'sionrbot-blog';
    executeRollback({ worker, versionRef: uuidA }, runner);
    expect(listVersions).not.toHaveBeenCalled();
    expect(deployVersion).toHaveBeenCalledWith(worker, uuidA);
    executeRollback({ worker, versionRef: 'site-tag' }, runner);
    expect(listVersions).toHaveBeenCalledTimes(2);
    expect(deployVersion).toHaveBeenCalledWith(worker, uuidB);
  });

  test.each([100, 101])('bounds tag resolution at 100 versions for a match at %i', (position) => {
    const deployVersion = vi.fn();
    let requested = 0;
    const runner: RollbackRunner = {
      listVersions(_, page, size) {
        requested += size;
        if (requested > 100) throw new Error('Exceeded window');
        return Array.from({ length: size }, (_, i) =>
          (page - 1) * size + i + 1 === position
            ? { id: uuidA, annotations: { 'workers/tag': 'site-tag' } }
            : {},
        );
      },
      deployVersion,
    };
    const rollback = () => executeRollback({ worker: 'worker', versionRef: 'site-tag' }, runner);
    if (position === 100) expect(rollback()).toBe(uuidA);
    else {
      expect(rollback).toThrow(/deploy-site.yml.*code_ref.*content_ref/);
      expect(deployVersion).not.toHaveBeenCalled();
    }
    expect(requested).toBe(100);
  });
});

test('CLI fails on an empty tag history and reports the active deployment separately', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rollback-'));
  try {
    const id = '11111111-2222-3333-4444-555555555555';
    writeFileSync(
      join(dir, 'vp'),
      `#!/bin/sh
case "$*" in
  "exec cf workers versions list --worker blog --page 1 --per-page "*) echo '[]' ;;
  "exec cf workers deployments list --worker blog --per-page 1") echo '{"deployments":[{"versions":[{"version_id":"${id}","percentage":100}]}]}' ;;
  *) exit 2 ;;
esac
`,
      { mode: 0o755 },
    );
    const output = join(dir, 'output');
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ['scripts/rollback-workers.ts', '--worker', 'blog', ...args], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: output },
      });
    const missing = run('--version-ref', 'site-missing');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/deploy-site.yml.*code_ref.*content_ref/);
    expect(run('--capture-previous').status).toBe(0);
    expect(readFileSync(output, 'utf8')).toContain(`previous_version_id=${id}\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
