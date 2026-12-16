import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vite-plus/test';
import {
  buildDeploymentsVersionsArg,
  executeRollback,
  isUuid,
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

    const usesRefs = [...rollbackWorkflow.matchAll(/^\s+(?:-\s+)?uses:\s*(\S+)/gm)].map(
      (match) => match[1],
    );
    expect(usesRefs.length).toBeGreaterThan(0);
    for (const ref of usesRefs) {
      expect(ref, `rollback.yml pins ${ref} to a full SHA`).toMatch(/@[0-9a-f]{40}$/u);
    }
  });

  test('attempts instant Workers version rollback, falls back to verified stable tag rebuild, and verifies headers', () => {
    expect(rollbackWorkflow).toContain('node scripts/rollback-workers.ts');
    expect(rollbackWorkflow).toContain('--worker sionrbot-blog');
    expect(rollbackWorkflow).toContain('--version-ref "$VERSION_REF"');
    expect(rollbackWorkflow).toContain('--reason "$REASON"');

    expect(rollbackWorkflow).toContain("if: ${{ steps.rollback.outputs.mode == 'rebuild' }}");
    expect(rollbackWorkflow).toContain(
      'git rev-parse --verify "refs/tags/${VERSION_REF}^{commit}"',
    );
    expect(rollbackWorkflow).toContain(
      'gh release view "$VERSION_REF" --json tagName,isDraft,isPrerelease',
    );
    expect(rollbackWorkflow).toContain('ref: refs/tags/${{ inputs.version_ref }}');
    expect(rollbackWorkflow).toContain('vp run --no-cache build');
    expect(rollbackWorkflow).toContain('node scripts/check-production-output.ts dist "$SITE_URL"');
    expect(rollbackWorkflow).toContain('vp exec cf deploy ./dist --dry-run');
    expect(rollbackWorkflow).toContain('--tag "rollback-${VERSION_REF}"');
    expect(rollbackWorkflow).toContain('--message "rollback to ${VERSION_REF}: ${REASON}"');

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
    expect(
      parseRollbackArgs([
        '--worker',
        'sionrbot-blog',
        '--version-ref',
        'v1.12.0',
        '--reason',
        'Broken search index',
      ]),
    ).toEqual({
      worker: 'sionrbot-blog',
      versionRef: 'v1.12.0',
      reason: 'Broken search index',
    });

    expect(
      parseRollbackArgs([
        '--worker',
        'sionrbot-blog',
        '--version-ref',
        uuidA,
        '--reason',
        'Emergency rollback',
      ]).versionRef,
    ).toBe(uuidA);

    expect(() =>
      parseRollbackArgs(['--worker', '', '--version-ref', 'v1.12.0', '--reason', 'bad']),
    ).toThrow('Invalid --worker');
    expect(() =>
      parseRollbackArgs(['--worker', 'sionrbot-blog', '--version-ref', '../bad', '--reason', 'x']),
    ).toThrow('Invalid --version-ref');
    expect(() =>
      parseRollbackArgs(['--worker', 'sionrbot-blog', '--version-ref', 'v1.12.0', '--reason', ' ']),
    ).toThrow('non-empty --reason');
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

  test('executeRollback promotes UUID directly, resolves tags, or falls back to rebuild mode', () => {
    const listVersions = vi.fn<RollbackRunner['listVersions']>(() => [
      { id: uuidB, created_on: '2026-12-10T00:00:00Z', annotations: { 'workers/tag': 'v1.12.0' } },
    ]);
    const deployVersion = vi.fn<RollbackRunner['deployVersion']>();
    const runner: RollbackRunner = { listVersions, deployVersion };

    const direct = executeRollback(
      { worker: 'sionrbot-blog', versionRef: uuidA, reason: 'Direct UUID' },
      runner,
    );
    expect(direct).toEqual({ mode: 'instant', versionId: uuidA });
    expect(listVersions).not.toHaveBeenCalled();
    expect(deployVersion).toHaveBeenCalledWith('sionrbot-blog', uuidA);

    deployVersion.mockClear();
    const byTag = executeRollback(
      { worker: 'sionrbot-blog', versionRef: 'v1.12.0', reason: 'Known tag' },
      runner,
    );
    expect(byTag).toEqual({ mode: 'instant', versionId: uuidB });
    expect(listVersions).toHaveBeenCalledWith('sionrbot-blog');
    expect(deployVersion).toHaveBeenCalledWith('sionrbot-blog', uuidB);

    deployVersion.mockClear();
    const missing = executeRollback(
      { worker: 'sionrbot-blog', versionRef: 'v1.0.0', reason: 'Expired version' },
      runner,
    );
    expect(missing).toEqual({ mode: 'rebuild', versionId: null });
    expect(deployVersion).not.toHaveBeenCalled();
  });
});
