import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const warmCacheWorkflow = readFileSync(
  new URL('../../.github/workflows/warm-ci-cache.yml', import.meta.url),
  'utf8',
);
const updateDependenciesWorkflow = readFileSync(
  new URL('../../.github/workflows/update-dependencies.yml', import.meta.url),
  'utf8',
);
const auditDependenciesWorkflow = readFileSync(
  new URL('../../.github/workflows/audit-dependencies.yml', import.meta.url),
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

test('browser shards use a static 8-row host-native matrix, enforce --strict-cache, and skip timings cache', () => {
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

  expect(browserJob).toContain('bash scripts/ci-install-webkit-deps.sh apply');
  expect(browserJob).toContain('bash scripts/ci-install-chromium-font.sh');
  expect(browserJob).toContain(
    "webkit-sysroot-v1-${{ runner.os }}-${{ runner.arch }}-ubuntu-24.04-${{ steps.webkit_sysroot_meta.outputs.image }}-${{ hashFiles('scripts/ci-install-webkit-deps.sh') }}",
  );
  expect(browserJob).toContain('timeout-minutes: 4');
  expect(browserJob).toContain('scripts/verify-ci-browsers.ts host');
  expect(browserJob).toContain(
    'vp run --no-cache test:e2e --variant "$VARIANT" --target "$TARGET" --strict-cache "${extra[@]}"',
  );
  expect(browserJob).toContain('SHARD: ${{ matrix.shard }}');
  expect(browserJob).toContain('extra+=(--shard "$SHARD")');
  expect(browserJob).toContain(
    "CHANGED_SINCE: ${{ github.event_name == 'pull_request' && format('origin/{0}', github.base_ref) || '' }}",
  );
  expect(browserJob).toContain('extra+=(--changed-since "$CHANGED_SINCE" --pass-with-no-tests)');
  expect(browserJob).not.toMatch(/dockerd|docker pull|docker run|docker exec|ci-playwright-images/);
  expect(browserJob).not.toMatch(/e2e-timings|timings_meta|timings_cache|--timings/);
  expect(browserJob).toContain('>> "$GITHUB_STEP_SUMMARY"');
  expect(browserJob).toContain('name: Upload E2E report');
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

test('warm-ci-cache warms host dependency and WebKit sysroot caches on both branches without any Playwright container job', () => {
  const hostJob = jobBlock(warmCacheWorkflow, 'host');
  expect(warmCacheWorkflow).not.toContain('\n  dependencies:\n');
  expect(warmCacheWorkflow).not.toContain('container:');
  expect(hostJob).not.toMatch(/^    if:/m);
  expect(hostJob).toContain('runs-on: ubuntu-24.04');
  expect(hostJob).toContain(
    "webkit-sysroot-v1-${{ runner.os }}-${{ runner.arch }}-ubuntu-24.04-${{ steps.webkit_sysroot_meta.outputs.image }}-${{ hashFiles('scripts/ci-install-webkit-deps.sh') }}",
  );
  expect(hostJob).toContain('bash scripts/ci-install-webkit-deps.sh build');
});

test('pnpm/update replaces Dependabot with SHA-pinned weekly update and daily audit workflows', () => {
  expect(existsSync(new URL('../../.github/dependabot.yml', import.meta.url))).toBe(false);

  for (const [name, content] of [
    ['update-dependencies.yml', updateDependenciesWorkflow],
    ['audit-dependencies.yml', auditDependenciesWorkflow],
  ] as const) {
    expect(content, `${name} resets default token permissions`).toContain('permissions: {}');
    expect(content, `${name} guards against forks`).toContain(
      "if: github.repository == 'sionrbot-studio/blog'",
    );
    expect(content, `${name} avoids cancelling active runs`).toContain('cancel-in-progress: false');
    expect(content, `${name} uses client-id instead of deprecated app-id`).toContain(
      'client-id: ${{ vars.PNPM_UPDATE_APP_CLIENT_ID }}',
    );
    expect(content, `${name} does not use deprecated app-id`).not.toContain('app-id:');
    expect(content, `${name} disables local git hooks during CI force-push`).toContain(
      "GIT_CONFIG_COUNT: '1'\n  GIT_CONFIG_KEY_0: core.hooksPath\n  GIT_CONFIG_VALUE_0: /dev/null",
    );
    const usesRefs = [...content.matchAll(/^\s+(?:-\s+)?uses:\s*(\S+)/gm)].map((match) => match[1]);
    expect(usesRefs.length, `${name} uses pinned actions`).toBeGreaterThan(0);
    for (const ref of usesRefs) {
      expect(ref, `${name} pins ${ref} to a full SHA`).toMatch(/@[0-9a-f]{40}$/u);
    }
  }

  expect(updateDependenciesWorkflow).toContain("- cron: '0 18 * * 1'");
  expect(updateDependenciesWorkflow).toContain('permission-contents: write');
  expect(updateDependenciesWorkflow).toContain('permission-pull-requests: write');
  expect(updateDependenciesWorkflow).toContain('permission-workflows: write');
  expect(updateDependenciesWorkflow).toContain('update-deps: latest');
  expect(updateDependenciesWorkflow).toContain('github-actions: true');
  expect(updateDependenciesWorkflow).toContain('changesets: false');
  expect(updateDependenciesWorkflow).toContain("pr-title: 'chore(deps): update dependencies'");
  expect(updateDependenciesWorkflow).toContain('post-update: |');
  expect(updateDependenciesWorkflow).toContain('nodeVersion:');
  expect(updateDependenciesWorkflow).toContain('verify: |');
  expect(updateDependenciesWorkflow).toContain('vp run --no-cache check');
  expect(updateDependenciesWorkflow).toContain('vp run build');

  expect(auditDependenciesWorkflow).toContain("- cron: '0 19 * * *'");
  expect(auditDependenciesWorkflow).toContain('permission-contents: write');
  expect(auditDependenciesWorkflow).toContain('permission-pull-requests: write');
  expect(auditDependenciesWorkflow).not.toContain('permission-workflows:');
  expect(auditDependenciesWorkflow).toContain('update-deps: audit');
  expect(auditDependenciesWorkflow).toContain('audit-fix: both');
  expect(auditDependenciesWorkflow).toContain('changesets: false');
  expect(auditDependenciesWorkflow).toContain(
    "pr-title: 'fix(deps): update vulnerable dependencies'",
  );
  expect(auditDependenciesWorkflow).not.toContain('verify:');
});
