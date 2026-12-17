import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const previewCleanupWorkflow = readFileSync(
  new URL('../../.github/workflows/preview-cleanup.yml', import.meta.url),
  'utf8',
);
const aiWorkflow = readFileSync(
  new URL('../../.github/workflows/e2e-ai.yml', import.meta.url),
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

const SETUP_VP_REF = 'voidzero-dev/setup-vp@12ac3887d08942687c0a9b09c59b320aacd7bf11';

const ciJobs = [
  'stage_preflight',
  'verify_contracts',
  'verify_e2e',
  'verify_lighthouse',
  'verify_preview',
  'ci_gate',
] as const;

function jobBlock(text: string, name: string): string {
  const after = text.split(`\n  ${name}:\n`)[1];
  expect(after, `Missing job ${name}`).toBeDefined();
  return after.split(/\n  [a-z0-9_-]+:\n/)[0];
}

function parseNeeds(jobBody: string): string[] {
  const match = /^    needs:\s*\[([\s\S]*?)\]/m.exec(jobBody);
  return match ? (match[1]!.match(/[a-z0-9_-]+/g) ?? []) : [];
}

describe('CI consolidated preflight, 4-shard Lighthouse, and fail-closed gate contract', () => {
  test('declares consolidated stage_preflight, parallel verify fan-out, and ci_gate with native setup-vp', () => {
    const declarations = [...workflow.split('\njobs:\n')[1].matchAll(/^  ([a-z0-9_-]+):$/gm)].map(
      (match) => match[1],
    );
    expect(declarations).toEqual([...ciJobs]);
    expect(workflow).not.toMatch(/^\s+paths(?:-ignore)?:/m);
    expect(workflow).not.toContain('ci-scope.ts');
    expect(workflow).not.toContain('./.github/actions/dependencies');
    expect(workflow).not.toContain('actions/setup-node');
    expect(workflow).toContain('SITE_URL: https://sionrbot.xyz/');
    expect(workflow).toContain(
      '  merge_group:\n    types: [checks_requested]\n    branches: [main]',
    );
    expect(workflow).toContain('  pull_request:');
    expect(workflow).toContain('  workflow_dispatch:');

    expect(existsSync(new URL('../../.github/workflows/warm-ci-cache.yml', import.meta.url))).toBe(
      false,
    );
    expect(
      existsSync(new URL('../../.github/actions/dependencies/action.yml', import.meta.url)),
    ).toBe(false);

    const expectedNeeds: Record<(typeof ciJobs)[number], string[]> = {
      stage_preflight: [],
      verify_contracts: ['stage_preflight'],
      verify_e2e: ['stage_preflight'],
      verify_lighthouse: ['stage_preflight'],
      verify_preview: ['stage_preflight'],
      ci_gate: ['stage_preflight', 'verify_contracts', 'verify_e2e', 'verify_lighthouse'],
    };

    for (const name of ciJobs) {
      const job = jobBlock(workflow, name);
      const header = job.split('    steps:')[0];
      expect(header, name).toContain('runs-on: ubuntu-24.04');
      expect(header, name).toMatch(/^    timeout-minutes: \d+$/m);
      expect(parseNeeds(header), `${name} needs`).toEqual(expectedNeeds[name]);
      if (name === 'stage_preflight') {
        expect(header, name).not.toMatch(/^    if:/m);
      } else if (name !== 'ci_gate') {
        expect(header, name).toContain("needs.stage_preflight.outputs.scope == 'full'");
      }
      if (name !== 'ci_gate') {
        expect(job, name).toContain('fetch-depth: 0');
        expect(job, name).toContain('filter: blob:none');
        expect(job, name).toContain(`uses: ${SETUP_VP_REF}`);
        expect(job, name).toContain('cache: true');
        expect(job, name).toContain('cache-toolchain: true');
      }
    }
  });

  test('stage_preflight consolidates release-gate, fast-path scope, quality, unit, audit, and conditional build', () => {
    const preflightJob = jobBlock(workflow, 'stage_preflight');
    expect(preflightJob).toContain(
      'permissions:\n      contents: read\n      actions: read\n      pull-requests: read',
    );
    expect(preflightJob).toContain('scope: ${{ steps.scope.outputs.scope }}');
    expect(preflightJob).toContain(
      'dist-artifact: ci-dist-${{ github.run_id }}-${{ github.run_attempt }}',
    );
    expect(preflightJob).toContain('run: node scripts/release-gate.ts');
    expect(preflightJob).toContain('run: node scripts/ci-fast-path.ts');
    expect(preflightJob).toContain("github.base_ref == 'release'");
    expect(preflightJob).toContain("startsWith(github.head_ref, 'back-merge/')");
    expect(preflightJob).toContain('run: vp run --no-cache quality');
    expect(preflightJob).toContain('run: vp run verify:pins');
    expect(preflightJob).toContain('run: vp run --no-cache test:unit\n');
    expect(preflightJob).toContain('run: vp run --no-cache test:unit:tz\n');
    expect(preflightJob).toContain('run: vp run audit');
    expect(preflightJob).toContain('run: SITE_URL=https://sionrbot.xyz/ vp run --no-cache build');
    expect(preflightJob).toContain(
      'run: node scripts/check-production-output.ts dist https://sionrbot.xyz/',
    );
    expect(preflightJob).toContain('name: ci-dist-${{ github.run_id }}-${{ github.run_attempt }}');
    expect(preflightJob).toContain('path: dist/');
    expect(preflightJob).toContain('if-no-files-found: error');
  });

  test('verify_contracts reuses built dist across 2 shards and runs links:check:ci once', () => {
    const contractsJob = jobBlock(workflow, 'verify_contracts');
    expect(contractsJob).toContain('shard: [1, 2]');
    expect(contractsJob).toContain('name: ${{ needs.stage_preflight.outputs.dist-artifact }}');
    expect(contractsJob).toContain('run: vp run test:build:ci --shard=${{ matrix.shard }}/2');
    expect(contractsJob).toContain('if: matrix.shard == 1');
    expect(contractsJob).toContain('run: vp run links:check:ci');
    expect(contractsJob).toContain('name: Preserve diagnostic reports');
  });

  test('Stage 2.4 verify_e2e uses a 7-shard matrix without production-path via ./.github/actions/browsers', () => {
    const browserJob = jobBlock(workflow, 'verify_e2e');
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
    ];
    for (const row of expectedRows) {
      expect(browserJob).toContain(row);
    }
    expect(browserJob.match(/- variant:/g)).toHaveLength(expectedRows.length);
    expect(browserJob).not.toContain('production-path');

    expect(browserJob).toContain('uses: ./.github/actions/browsers');
    expect(browserJob).toContain('target: ${{ matrix.target }}');
    expect(browserJob).toContain("save-webkit-cache: ${{ matrix.variant == 'rendering' }}");
    expect(browserJob).toContain(
      'vp run test:e2e --variant "$VARIANT" --target "$TARGET" --strict-cache "${extra[@]}"',
    );
    expect(browserJob).toContain('SHARD: ${{ matrix.shard }}');
    expect(browserJob).toContain('extra+=(--shard "$SHARD")');
    expect(browserJob).toContain(
      "CHANGED_SINCE: ${{ github.event_name == 'pull_request' && format('origin/{0}', github.base_ref) || '' }}",
    );
    expect(browserJob).toContain('extra+=(--changed-since "$CHANGED_SINCE" --pass-with-no-tests)');
    expect(browserJob).not.toMatch(
      /dockerd|docker pull|docker run|docker exec|ci-playwright-images/,
    );
    expect(browserJob).not.toMatch(/e2e-timings|timings_meta|timings_cache|--timings/);
    expect(browserJob).toContain('>> "$GITHUB_STEP_SUMMARY"');
    expect(browserJob).toContain('name: Upload E2E report');
  });

  test('verify_lighthouse reuses built dist across 4 preset/shard runners', () => {
    const lighthouseJob = jobBlock(workflow, 'verify_lighthouse');
    expect(lighthouseJob).toContain('name: ${{ needs.stage_preflight.outputs.dist-artifact }}');
    expect(lighthouseJob).toContain('uses: ./.github/actions/browsers');
    expect(lighthouseJob).toContain('target: desktop');
    for (const row of [
      "- preset: mobile\n            shard: '1/2'",
      "- preset: mobile\n            shard: '2/2'",
      "- preset: desktop\n            shard: '1/2'",
      "- preset: desktop\n            shard: '2/2'",
    ]) {
      expect(lighthouseJob).toContain(row);
    }
    expect(lighthouseJob.match(/- preset:/g)).toHaveLength(4);
    expect(lighthouseJob).toContain(
      'run: vp run lighthouse:ci --preset ${{ matrix.preset }} --shard ${{ matrix.shard }}',
    );
    expect(lighthouseJob).toContain('path: .lighthouseci/');
  });

  test('verify_preview skips release-mechanics PRs and verifies HTTP + browser on feature/content/hotfix PRs', () => {
    const previewJob = jobBlock(workflow, 'verify_preview');
    expect(previewJob).toContain("needs.stage_preflight.outputs.scope == 'full'");
    expect(previewJob).toContain("github.event_name == 'pull_request'");
    expect(previewJob).toContain(
      'github.event.pull_request.head.repo.full_name == github.repository',
    );
    expect(previewJob).toContain("startsWith(github.head_ref, 'promote/')");
    expect(previewJob).toContain(
      "github.head_ref == 'release-please--branches--release--components--sionrbot-blog'",
    );
    expect(previewJob).toContain("startsWith(github.head_ref, 'back-merge/')");
    expect(previewJob).toContain('permissions:\n      contents: read\n      pull-requests: write');
    expect(previewJob).toContain('name: ${{ needs.stage_preflight.outputs.dist-artifact }}');
    expect(previewJob).toContain('X-Robots-Tag: noindex');
    expect(previewJob).toContain(
      'vp exec cf previews deploy ./dist --preview-name "pr-${PR_NUMBER}"',
    );
    expect(previewJob).toContain('run: node scripts/smoke-site.ts --check-headers "$PREVIEW_URL"');
    expect(previewJob).toContain('uses: ./.github/actions/browsers');
    expect(previewJob).toContain('run: vp run verify:preview:browser "$PREVIEW_URL"');
    expect(previewJob).toContain("const marker = '<!-- sionrbot-preview-url -->';");
  });

  test('ci_gate enforces fail-closed verification for full and release fast-path scopes', () => {
    const gateJob = jobBlock(workflow, 'ci_gate');
    expect(gateJob).toContain('if: ${{ !cancelled() }}');
    expect(gateJob).toContain('JOB_RESULTS: ${{ toJSON(needs) }}');
    expect(gateJob).not.toContain('actions/checkout');
    expect(gateJob).not.toContain('setup-vp');

    const script = gateJob
      .split("node --input-type=module <<'NODE'\n")[1]!
      .split('\n          NODE')[0]!
      .split('\n')
      .map((line) => line.replace(/^          /, ''))
      .join('\n');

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

    expect(runGate(allSuccess, 'full', 'merge_group').status).toBe(0);
    expect(runGate(fastPathSkipped, 'release-meta', 'pull_request').status).toBe(0);
    expect(runGate(fastPathSkipped, 'verified-promote', 'pull_request').status).toBe(0);

    // Fail closed on unexpected skip in full mode, fast-path on merge_group, failed stage, or invalid scope
    expect(runGate(fastPathSkipped, 'full', 'pull_request').status).toBe(1);
    expect(runGate(fastPathSkipped, 'release-meta', 'merge_group').status).toBe(1);
    expect(runGate(fastPathSkipped, 'verified-promote', 'merge_group').status).toBe(1);
    expect(
      runGate({ ...allSuccess, verify_lighthouse: { result: 'failure' } }, 'full').status,
    ).toBe(1);
    expect(runGate(fastPathSkipped, 'unknown', 'pull_request').status).toBe(1);
  });
});

describe('Supporting CI workflows', () => {
  test('preview-cleanup deletes PR Previews on PR close, skips release-mechanics PRs, and tolerates missing previews', () => {
    expect(previewCleanupWorkflow).toContain('pull_request:\n    types: [closed]');
    expect(previewCleanupWorkflow).toContain(
      'github.event.pull_request.head.repo.full_name == github.repository',
    );
    expect(previewCleanupWorkflow).toContain("startsWith(github.head_ref, 'promote/')");
    expect(previewCleanupWorkflow).toContain(
      "github.head_ref == 'release-please--branches--release--components--sionrbot-blog'",
    );
    expect(previewCleanupWorkflow).toContain("startsWith(github.head_ref, 'back-merge/')");
    expect(previewCleanupWorkflow).toContain(`uses: ${SETUP_VP_REF}`);
    expect(previewCleanupWorkflow).toContain(
      'vp exec cf previews delete "pr-${PR_NUMBER}" --worker sionrbot-blog --force',
    );
    expect(previewCleanupWorkflow).toMatch(/not found\|does not exist\|404\|no preview/);
  });

  test('E2E AI workflow unifies on setup-vp, ./.github/actions/browsers, and built live preview', () => {
    expect(aiWorkflow).toContain(`uses: ${SETUP_VP_REF}`);
    expect(aiWorkflow).toContain('uses: ./.github/actions/browsers');
    expect(aiWorkflow).toContain('target: desktop,narrow');
    expect(aiWorkflow).toContain('SITE_URL: https://sionrbot.xyz/');
    expect(aiWorkflow).toContain('run: SITE_URL=https://sionrbot.xyz/ vp run build');
    expect(aiWorkflow).toContain('run: vp run test:e2e:live:ci --timings .e2e/timings-ai.json');
    expect(aiWorkflow).toContain('run: vp run test:e2e:ai');
    expect(aiWorkflow).toContain(
      'GOOGLE_GENERATIVE_AI_API_KEY: ${{ secrets.GOOGLE_GENERATIVE_AI_API_KEY }}',
    );
    expect(aiWorkflow).toContain("E2E_TELEMETRY_DISABLED: '1'");
    expect(aiWorkflow).toContain('name: Upload E2E report');
    expect(aiWorkflow).toContain('name: Upload E2E artifacts');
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
      expect(content, `${name} avoids cancelling active runs`).toContain(
        'cancel-in-progress: false',
      );
      expect(content, `${name} uses client-id instead of deprecated app-id`).toContain(
        'client-id: ${{ vars.PNPM_UPDATE_APP_CLIENT_ID }}',
      );
      expect(content, `${name} does not use deprecated app-id`).not.toContain('app-id:');
      expect(content, `${name} disables local git hooks during CI force-push`).toContain(
        "GIT_CONFIG_COUNT: '1'\n  GIT_CONFIG_KEY_0: core.hooksPath\n  GIT_CONFIG_VALUE_0: /dev/null",
      );
      expect(content, `${name} references pre-commit hook`).toContain('.vite-hooks/pre-commit');
      expect(content, `${name} does not reference retired pre-push hook`).not.toContain('pre-push');
      expect(content, `${name} uses setup-vp`).toContain(`uses: ${SETUP_VP_REF}`);

      const usesRefs = [...content.matchAll(/^\s+(?:-\s+)?uses:\s*(\S+)/gm)].map(
        (match) => match[1],
      );
      expect(usesRefs.length, `${name} uses pinned actions`).toBeGreaterThan(0);
      for (const ref of usesRefs) {
        expect(ref, `${name} pins ${ref} to a full SHA`).toMatch(/@[0-9a-f]{40}$/u);
      }
    }

    expect(updateDependenciesWorkflow).toContain("- cron: '0 18 * * 1'");
    expect(updateDependenciesWorkflow).toContain('SITE_URL: https://sionrbot.xyz/');
    expect(updateDependenciesWorkflow).toContain('permission-contents: write');
    expect(updateDependenciesWorkflow).toContain('permission-pull-requests: write');
    expect(updateDependenciesWorkflow).toContain('permission-workflows: write');
    expect(updateDependenciesWorkflow).toContain('update-deps: latest');
    expect(updateDependenciesWorkflow).toContain('github-actions: true');
    expect(updateDependenciesWorkflow).toContain('changesets: false');
    expect(updateDependenciesWorkflow).toContain("pr-title: 'chore(deps): update dependencies'");
    expect(updateDependenciesWorkflow).not.toContain('post-update:');
    expect(updateDependenciesWorkflow).not.toContain('nodeVersion:');
    expect(updateDependenciesWorkflow).toContain('verify: |');
    expect(updateDependenciesWorkflow).toContain('vp run --no-cache quality');
    expect(updateDependenciesWorkflow).toContain('vp run --no-cache test:unit');
    expect(updateDependenciesWorkflow).toContain('vp run --no-cache build');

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
});
