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
  'stage_quality',
  'stage_test_unit',
  'stage_build',
  'verify_contracts',
  'verify_e2e',
  'verify_lighthouse',
  'verify_security',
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

describe('CI 4-stage sequential workflow contract', () => {
  test('declares 4 sequential stages with native setup-vp and no custom dependency cache', () => {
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
      stage_quality: [],
      stage_test_unit: ['stage_quality'],
      stage_build: ['stage_test_unit'],
      verify_contracts: ['stage_build'],
      verify_e2e: ['stage_build'],
      verify_lighthouse: ['stage_build'],
      verify_security: ['stage_build'],
      verify_preview: ['stage_build'],
      ci_gate: [
        'stage_quality',
        'stage_test_unit',
        'stage_build',
        'verify_contracts',
        'verify_e2e',
        'verify_lighthouse',
        'verify_security',
      ],
    };

    for (const name of ciJobs) {
      const job = jobBlock(workflow, name);
      const header = job.split('    steps:')[0];
      expect(header, name).toContain('runs-on: ubuntu-24.04');
      expect(header, name).toMatch(/^    timeout-minutes: \d+$/m);
      expect(parseNeeds(header), `${name} needs`).toEqual(expectedNeeds[name]);
      if (name !== 'verify_preview' && name !== 'ci_gate') {
        expect(header, name).not.toMatch(/^    if:/m);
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

  test('Stage 2.1 runs release-gate policy, unified quality gate, and release pin verification', () => {
    const qualityJob = jobBlock(workflow, 'stage_quality');
    expect(qualityJob).toContain('permissions:\n      contents: read\n      pull-requests: read');
    expect(qualityJob).toContain('run: node scripts/release-gate.ts');
    expect(qualityJob).toContain('GITHUB_TOKEN: ${{ github.token }}');
    expect(qualityJob).toContain("github.base_ref == 'release'");
    expect(qualityJob).toContain("startsWith(github.head_ref, 'back-merge/')");
    expect(qualityJob).toContain('run: vp run --no-cache quality');
    expect(qualityJob).toContain('run: vp run verify:pins');
  });

  test('Stage 2.2 runs both unit and timezone suites without the Vite+ task cache', () => {
    const unitJob = jobBlock(workflow, 'stage_test_unit');
    expect(unitJob).toContain('run: vp run --no-cache test:unit\n');
    expect(unitJob).toContain(
      "if: ${{ !cancelled() && steps.unit_tests.outcome != 'skipped' }}\n" +
        '        name: Run timezone unit tests\n' +
        '        run: vp run --no-cache test:unit:tz\n',
    );
  });

  test('Stage 2.3 builds a single root-path production site and uploads dist artifact', () => {
    const buildJob = jobBlock(workflow, 'stage_build');
    expect(buildJob).toContain('run: SITE_URL=https://sionrbot.xyz/ vp run --no-cache build');
    expect(buildJob).toContain(
      'run: node scripts/check-production-output.ts dist https://sionrbot.xyz/',
    );
    expect(buildJob).toContain(
      'dist-artifact: ci-dist-${{ github.run_id }}-${{ github.run_attempt }}',
    );
    expect(buildJob).toContain('name: ci-dist-${{ github.run_id }}-${{ github.run_attempt }}');
    expect(buildJob).toContain('path: dist/');
    expect(buildJob).toContain('if-no-files-found: error');
  });

  test('Stage 2.4 verify_contracts reuses built dist across 2 shards and runs links:check:ci once', () => {
    const contractsJob = jobBlock(workflow, 'verify_contracts');
    expect(contractsJob).toContain('shard: [1, 2]');
    expect(contractsJob).toContain('name: ${{ needs.stage_build.outputs.dist-artifact }}');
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

  test('Stage 2.4 verify_lighthouse and verify_security reuse stage_build and run Lighthouse CI + audit', () => {
    const lighthouseJob = jobBlock(workflow, 'verify_lighthouse');
    expect(lighthouseJob).toContain('name: ${{ needs.stage_build.outputs.dist-artifact }}');
    expect(lighthouseJob).toContain('uses: ./.github/actions/browsers');
    expect(lighthouseJob).toContain('target: desktop');
    expect(lighthouseJob).toContain('run: vp run lighthouse:ci');
    expect(lighthouseJob).toContain('path: .lighthouseci/');

    const securityJob = jobBlock(workflow, 'verify_security');
    expect(securityJob).toContain('run: vp run audit');
  });

  test('Stage 2.4 verify_preview skips release-mechanics PRs and verifies HTTP + browser on feature/content/hotfix PRs', () => {
    const previewJob = jobBlock(workflow, 'verify_preview');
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
    expect(previewJob).toContain('name: ${{ needs.stage_build.outputs.dist-artifact }}');
    expect(previewJob).toContain('X-Robots-Tag: noindex');
    expect(previewJob).toContain(
      'vp exec cf previews deploy ./dist --preview-name "pr-${PR_NUMBER}"',
    );
    expect(previewJob).toContain('run: node scripts/smoke-site.ts --check-headers "$PREVIEW_URL"');
    expect(previewJob).toContain('uses: ./.github/actions/browsers');
    expect(previewJob).toContain('run: vp run verify:preview:browser "$PREVIEW_URL"');
    expect(previewJob).toContain("const marker = '<!-- sionrbot-preview-url -->';");
  });

  test('ci_gate aggregates all required CI stages fail-closed without checkout or setup-vp overhead', () => {
    const gateJob = jobBlock(workflow, 'ci_gate');
    expect(gateJob).toContain('if: ${{ !cancelled() }}');
    expect(gateJob).toContain('JOB_RESULTS: ${{ toJSON(needs) }}');
    expect(gateJob).toContain("job.result !== 'success'");
    expect(gateJob).not.toContain('actions/checkout');
    expect(gateJob).not.toContain('setup-vp');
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
