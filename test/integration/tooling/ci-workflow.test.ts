import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { evaluateCiGate } from '../../../scripts/ci-gate.mjs';

function runGate(
  scope: string,
  event: string,
  preview: string,
  results: Record<string, string | undefined>,
  summary = '',
) {
  return evaluateCiGate({
    JOB_RESULTS: JSON.stringify(
      Object.fromEntries(Object.entries(results).map(([job, result]) => [job, { result }])),
    ),
    CI_SCOPE: scope,
    CI_REASON: 'test',
    EVENT_NAME: event,
    PREVIEW_EXPECTED: preview,
    GITHUB_STEP_SUMMARY: summary,
  });
}

const success = {
  stage_preflight: 'success',
  verify_contracts: 'success',
  verify_e2e: 'success',
  verify_lighthouse: 'success',
  verify_preview: 'success',
};

test.each([
  ['same repository', 'pull_request', 'full', 'true'],
  ['docs', 'pull_request', 'docs-only', 'false'],
  ['fork', 'pull_request', 'full', 'false'],
  ['manual', 'workflow_dispatch', 'full', 'false'],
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
  expect(runGate(scope, event, preview, expected, summary).failures).toEqual([]);
  expect(readFileSync(summary, 'utf8')).toContain(
    `| verify_preview | ${expected.verify_preview} |`,
  );
  const withAllSuccess = runGate(scope, event, preview, success);
  expect(withAllSuccess.failures.length > 0).toBe(scope === 'full' && preview === 'false');
  expect(
    runGate(scope, event, preview, { ...expected, verify_preview: 'failure' }).failures.length,
  ).toBeGreaterThan(0);
});

test('gate rejects invalid scopes, events and incomplete results', () => {
  for (const [scope, event, preview] of [
    ['other', 'pull_request', 'true'],
    ['full', 'push', 'false'],
    ['docs-only', 'workflow_dispatch', 'false'],
    ['full', 'pull_request', ''],
  ] as const)
    expect(runGate(scope, event, preview, success).failures.length).toBeGreaterThan(0);
  for (const job of Object.keys(success)) {
    for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
      const results = { ...success, [job]: result };
      expect(runGate('full', 'pull_request', 'true', results).failures.length, job).toBeGreaterThan(
        0,
      );
    }
  }
});
