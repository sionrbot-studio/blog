import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';
import { parse } from 'yaml';

test('ci_gate enforces fail-closed verification for full and release fast-path scopes', () => {
  const workflow = parse(
    readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8'),
  );
  const step = workflow.jobs.ci_gate.steps.find((s: { run?: string }) =>
    s.run?.includes('node --input-type=module'),
  );
  const script = /node --input-type=module <<'NODE'\n([\s\S]+?)\nNODE/.exec(step.run)?.[1];
  if (!script) throw new Error('Missing ci_gate inline script');

  const runGate = (
    jobs: Record<string, { result: string }>,
    scope: string,
    eventName = 'pull_request',
  ) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: {
        ...process.env,
        JOB_RESULTS: JSON.stringify(jobs),
        CI_SCOPE: scope,
        CI_REASON: 'test',
        EVENT_NAME: eventName,
        GITHUB_STEP_SUMMARY: '',
      },
      encoding: 'utf8',
    });

  const allSuccess = {
    stage_preflight: { result: 'success' },
    verify_contracts: { result: 'success' },
    verify_e2e: { result: 'success' },
    verify_lighthouse: { result: 'success' },
  };
  const fastPathSkipped = {
    stage_preflight: { result: 'success' },
    verify_contracts: { result: 'skipped' },
    verify_e2e: { result: 'skipped' },
    verify_lighthouse: { result: 'skipped' },
  };

  expect(runGate(allSuccess, 'full').status).toBe(0);
  expect(runGate(allSuccess, 'full', 'merge_group').status).toBe(0);
  expect(runGate(fastPathSkipped, 'release-meta', 'pull_request').status).toBe(0);

  // Fail closed on unexpected skip in full mode, fast-path on merge_group, failed stage, or invalid scope
  expect(runGate(fastPathSkipped, 'full', 'pull_request').status).toBe(1);
  expect(runGate(fastPathSkipped, 'release-meta', 'merge_group').status).toBe(1);
  expect(runGate(fastPathSkipped, 'verified-promote', 'pull_request').status).toBe(1);
  expect(runGate({ ...allSuccess, verify_lighthouse: { result: 'failure' } }, 'full').status).toBe(
    1,
  );
  expect(runGate(fastPathSkipped, 'unknown', 'pull_request').status).toBe(1);
});
