import { readFileSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const warmCacheWorkflow = readFileSync(
  new URL('../../.github/workflows/warm-ci-cache.yml', import.meta.url),
  'utf8',
);
const dependabotConfig = readFileSync(
  new URL('../../.github/dependabot.yml', import.meta.url),
  'utf8',
);

const staticJobs = ['checks', 'unit', 'contracts', 'browser'] as const;

function jobBlock(text: string, name: string): string {
  const after = text.split(`\n  ${name}:\n`)[1];
  expect(after, `Missing job ${name}`).toBeDefined();
  return after.split(/\n  \w+:\n/)[0];
}

test('CI uses static required jobs without scope or verify fan-in gates', () => {
  const declarations = [...workflow.split('\njobs:\n')[1].matchAll(/^  (\w+):$/gm)].map(
    (match) => match[1],
  );
  expect(declarations).toEqual([...staticJobs]);
  expect(workflow).not.toMatch(/^\s+paths(?:-ignore)?:/m);
  expect(workflow).not.toContain('ci-scope.ts');
  expect(workflow).toContain('  merge_group:\n    types: [checks_requested]\n    branches: [main]');
  expect(workflow).toContain('  pull_request:');
  expect(workflow).toContain('  workflow_dispatch:');

  for (const name of staticJobs) {
    const job = jobBlock(workflow, name);
    const header = job.split('    steps:')[0];
    expect(header).toContain('runs-on: ubuntu-24.04');
    expect(header).toMatch(/^    timeout-minutes: \d+$/m);
    expect(header).not.toMatch(/^    needs:/m);
    expect(header).not.toMatch(/^    if:/m);
    expect(job).toContain('fetch-depth: 0');
    expect(job).toContain('filter: blob:none');
    expect(job).toContain('uses: ./.github/actions/dependencies');
  }
});

test('checks consolidates release gate, typecheck, format, lint, build, link check, and PR cache saving', () => {
  const checksJob = jobBlock(workflow, 'checks');
  expect(checksJob).toContain('permissions:\n      contents: read\n      pull-requests: read');
  expect(checksJob).toContain('run: node scripts/release-gate.ts');
  expect(checksJob).toContain('GITHUB_TOKEN: ${{ github.token }}');
  expect(checksJob).toContain("github.base_ref == 'release'");
  expect(checksJob).toContain("startsWith(github.head_ref, 'back-merge/')");
  expect(checksJob).toContain('save-on-pr: true');
  expect(checksJob).toContain('run: vp run --no-cache check');
  expect(checksJob).toContain('vp check & combined=$!');
  expect(checksJob).toContain('vp run --no-cache lint:astro & astro=$!');
  expect(checksJob).toContain('run: vp run build');
  expect(checksJob).toContain(
    "vp dlx linkinator@8.1.0 dist --recurse --skip '^https?://(?!(localhost|127\\.0\\.0\\.1|\\[::1\\])[:/])'",
  );

  // Only checks saves node_modules on PRs to avoid redundant cache upload contention.
  for (const name of ['unit', 'contracts', 'browser'] as const) {
    expect(jobBlock(workflow, name)).not.toContain('save-on-pr:');
  }
});

test('both unit suites run without the Vite+ task cache', () => {
  const unitJob = jobBlock(workflow, 'unit');
  expect(unitJob).toContain('run: vp run i18n:check\n');
  expect(unitJob).toContain('run: vp run --no-cache test:unit\n');
  expect(unitJob).toContain(
    "if: ${{ !cancelled() && steps.unit_tests.outcome != 'skipped' }}\n" +
      '        run: vp run --no-cache test:unit:tz\n',
  );
});

test('contracts runs a 2-shard build contract matrix with failure diagnostics', () => {
  const contractsJob = jobBlock(workflow, 'contracts');
  expect(contractsJob).toContain('shard: [1, 2]');
  expect(contractsJob).toContain('run: vp run build');
  expect(contractsJob).toContain('run: vp run --no-cache test:build --shard=${{ matrix.shard }}/2');
  expect(contractsJob).toContain('name: Preserve diagnostic reports');
});

test('browser shards use a static 8-row matrix, enforce --strict-cache, skip timings cache, and protect model keys', () => {
  const browserJob = jobBlock(workflow, 'browser');
  expect(browserJob).toContain('timeout-minutes: 20');
  expect(browserJob).toContain("E2E_TELEMETRY_DISABLED: '1'");

  const expectedRows = [
    '- variant: default\n            target: desktop',
    '- variant: default\n            target: narrow',
    "- variant: default\n            target: webkit\n            shard: '1/2'",
    "- variant: default\n            target: webkit\n            shard: '2/2'",
    '- variant: i18n\n            target: desktop,narrow,webkit',
    '- variant: configured-forms\n            target: desktop,narrow,webkit',
    '- variant: rendering\n            target: desktop,narrow,webkit',
    '- variant: production-path\n            target: desktop',
  ];
  for (const row of expectedRows) {
    expect(browserJob).toContain(row);
  }
  expect(browserJob.match(/- variant:/g)).toHaveLength(expectedRows.length);

  expect(browserJob).toContain(
    '"${runner[@]}" vp run --no-cache test:e2e --variant "$VARIANT" --target "$TARGET" --strict-cache "${extra[@]}"',
  );
  expect(browserJob).toContain('SHARD: ${{ matrix.shard }}');
  expect(browserJob).toContain('extra+=(--shard "$SHARD")');
  expect(browserJob).toContain(
    "CHANGED_SINCE: ${{ github.event_name == 'pull_request' && format('origin/{0}', github.base_ref) || '' }}",
  );
  expect(browserJob).toContain('extra+=(--changed-since "$CHANGED_SINCE" --pass-with-no-tests)');
  expect(browserJob).toContain(
    'runner=(docker exec -e E2E_TELEMETRY_DISABLED -e GOOGLE_GENERATIVE_AI_API_KEY ci-browser)',
  );
  expect(browserJob).not.toMatch(/e2e-timings|timings_meta|timings_cache|--timings/);
  expect(browserJob).toContain('>> "$GITHUB_STEP_SUMMARY"');
  expect(browserJob).toContain('name: Upload E2E report');

  // Never pass GOOGLE_GENERATIVE_AI_API_KEY into the long-lived docker run container environment.
  const dockerRunBlock = browserJob.split('docker run ')[1].split('sleep infinity')[0];
  expect(dockerRunBlock).not.toContain('GOOGLE_GENERATIVE_AI_API_KEY');
});

test('E2E AI workflow adapts the web e2e workflow to vp, Playwright caching, and Gemini credentials', () => {
  const aiWorkflow = readFileSync(
    new URL('../../.github/workflows/e2e-ai.yml', import.meta.url),
    'utf8',
  );
  expect(aiWorkflow).toContain('uses: ./.github/actions/dependencies');
  expect(aiWorkflow).toContain('path: ~/.cache/ms-playwright');
  expect(aiWorkflow).toContain('vp exec e2e-web install chromium --with-deps');
  expect(aiWorkflow).toContain('run: vp run build');
  expect(aiWorkflow).toContain(
    'run: vp exec e2e run --reporter list,junit,markdown --timings .e2e/timings-ai.json',
  );
  expect(aiWorkflow).toContain('run: vp run --no-cache test:e2e:ai');
  expect(aiWorkflow).toContain(
    'GOOGLE_GENERATIVE_AI_API_KEY: ${{ secrets.GOOGLE_GENERATIVE_AI_API_KEY }}',
  );
  expect(aiWorkflow).toContain("E2E_TELEMETRY_DISABLED: '1'");
  expect(aiWorkflow).toContain('name: Upload E2E report');
  expect(aiWorkflow).toContain('name: Upload E2E artifacts');
});

test('a cold installation must succeed before saving the exact dependency tree', () => {
  const action = readFileSync(
    new URL('../../.github/actions/dependencies/action.yml', import.meta.url),
    'utf8',
  );
  const modulesStep = action.split('- id: modules\n')[1].split('- id: store_path\n')[0];
  expect(action).toContain('run: vp install --frozen-lockfile');
  expect(modulesStep).toContain('path: node_modules');
  expect(modulesStep).not.toMatch(/continue-on-error|restore-keys/);
  expect(action).not.toContain('continue-on-error');
  expect(action.indexOf('vp install')).toBeLessThan(action.indexOf('uses: actions/cache/save'));
});

test('warm-ci-cache limits the container warmer to release while warming host caches on both branches', () => {
  const containerJob = jobBlock(warmCacheWorkflow, 'dependencies');
  const hostJob = jobBlock(warmCacheWorkflow, 'host');
  expect(containerJob).toContain("if: github.ref == 'refs/heads/release'");
  expect(containerJob).toContain('runs-on: ubuntu-24.04');
  expect(hostJob).not.toMatch(/^    if:/m);
  expect(hostJob).toContain('runs-on: ubuntu-24.04');
});

test('dependabot disables automatic rebasing for both ecosystems', () => {
  expect(dependabotConfig.match(/^    rebase-strategy: disabled$/gm)).toHaveLength(2);
});
