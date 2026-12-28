import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { parse } from 'yaml';
import { releaseVersionBranch } from '../../../scripts/ci-fast-path.ts';

const { on, jobs } = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
const gate = jobs.ci_gate.steps.find(
  (step: { run?: string }) => step.run === 'node scripts/ci-gate.mjs',
);

test('the gate and preview use the same full, same-repo, non-release PR condition', () => {
  expect(gate.env.PREVIEW_EXPECTED).toBe(jobs.verify_preview.if);
  expect(jobs.verify_preview.if.replace(/\s+/g, ' ')).toBe(
    "${{ needs.stage_preflight.outputs.scope == 'full' && github.event_name == 'pull_request' && " +
      'github.event.pull_request.head.repo.full_name == github.repository && ' +
      `!(github.base_ref == 'main' && github.head_ref == '${releaseVersionBranch}') }}`,
  );
});

function runGate(
  scope: string,
  event: string,
  preview: string,
  results: Record<string, string>,
  summary = '',
) {
  return spawnSync(process.execPath, ['scripts/ci-gate.mjs'], {
    env: {
      JOB_RESULTS: JSON.stringify(
        Object.fromEntries(Object.entries(results).map(([job, result]) => [job, { result }])),
      ),
      CI_SCOPE: scope,
      CI_REASON: 'test',
      EVENT_NAME: event,
      PREVIEW_EXPECTED: preview,
      GITHUB_STEP_SUMMARY: summary,
    },
    encoding: 'utf8',
  });
}

const success = {
  stage_preflight: 'success',
  verify_contracts: 'success',
  verify_e2e: 'success',
  verify_lighthouse: 'success',
  verify_preview: 'success',
};

test('CI no longer runs or accepts merge groups', () => {
  expect(on).not.toHaveProperty('merge_group');
  const results = { ...success, verify_preview: 'skipped' };
  expect(runGate('full', 'merge_group', 'false', results).status).toBe(1);
});

test.each([
  ['same repository', 'pull_request', 'full', 'true'],
  ['docs', 'pull_request', 'docs-only', 'false'],
  ['fork', 'pull_request', 'full', 'false'],
  ['manual', 'workflow_dispatch', 'full', 'false'],
  ['release', 'pull_request', 'release-meta', 'false'],
  ['release fallback', 'pull_request', 'full', 'false'],
])('gate checks the expected jobs for %s', (_, event, scope, preview) => {
  const result = scope === 'full' ? 'success' : 'skipped';
  const expected = {
    stage_preflight: 'success',
    verify_contracts: result,
    verify_e2e: result,
    verify_lighthouse: result,
    verify_preview: preview === 'true' ? 'success' : 'skipped',
  };
  using dir = mkdtempDisposableSync(join(tmpdir(), 'ci-gate-'));
  const summary = join(dir.path, 'summary');
  expect(runGate(scope, event, preview, expected, summary).status).toBe(0);
  expect(readFileSync(summary, 'utf8')).toContain(
    `| verify_preview | ${expected.verify_preview} |`,
  );
  expect(runGate(scope, event, preview, success).status).toBe(
    scope === 'full' && preview === 'false' ? 1 : 0,
  );
  expect(runGate(scope, event, preview, { ...expected, verify_preview: 'failure' }).status).toBe(1);
});

test('gate rejects invalid scopes, events and incomplete results', () => {
  for (const [scope, event, preview] of [
    ['other', 'pull_request', 'true'],
    ['docs-only', 'workflow_dispatch', 'false'],
    ['release-meta', 'workflow_dispatch', 'false'],
    ['full', 'pull_request', ''],
  ] as const)
    expect(runGate(scope, event, preview, success).status).toBe(1);
  for (const job of Object.keys(success)) {
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      const results = { ...success, [job]: result };
      expect(runGate('full', 'pull_request', 'true', results).status, job).toBe(1);
    }
  }
});
