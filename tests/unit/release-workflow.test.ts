import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vite-plus/test';

const template = readFileSync(
  new URL('../../.github/workflows/release.yml', import.meta.url),
  'utf8',
);
const maintenance = readFileSync(
  new URL('../../.github/workflows/release-please.yml', import.meta.url),
  'utf8',
);

const SETUP_VP_REF = 'voidzero-dev/setup-vp@12ac3887d08942687c0a9b09c59b320aacd7bf11';

const jobOrder = [
  'admit',
  'stage_preflight',
  'verify_contracts',
  'verify_e2e',
  'verify_e2e_ai',
  'verify_lighthouse',
  'prepare',
  'deploy_workers',
  'refresh',
] as const;

const jobs = [
  ...template.matchAll(
    new RegExp(`^  (${jobOrder.join('|')}):\\n([\\s\\S]*?)(?=^  [a-z0-9_]+:|$(?![\\s\\S]))`, 'gm'),
  ),
].map((match) => ({
  id: match[1]!,
  body: match[2]!,
  steps: [
    ...match[2]!.matchAll(/^      - id: (\w+)\n([\s\S]*?)(?=^      - id: |$(?![\s\S]))/gm),
  ].map((step) => ({
    id: step[1]!,
    body: step[2]!,
    condition: step[2]!.match(/^        if: \$\{\{ (.*) \}\}$/m)?.[1],
  })),
}));
const steps = jobs.flatMap((job) => job.steps);

function parseJobNeeds(jobBody: string): string[] {
  const match = /^    needs:\s*\[([\s\S]*?)\]/m.exec(jobBody);
  return match ? (match[1]!.match(/[a-z0-9_]+/g) ?? []) : [];
}

// Evaluate actual template conditions with the Actions default success() guard.
// External operations are controlled outcomes, not live deployment calls. This
// verifies job/step wiring across all 5 sequential stages.
function execute(failingStep?: string, supersededGates: readonly string[] = [], kind = 'software') {
  const results: Record<string, { outcome: string; outputs: Record<string, string> }> = {};
  const attempted: string[] = [];
  const jobResults: Record<string, { result: string; outputs: Record<string, string> }> = {};
  for (const job of jobs) {
    const dependencies = parseJobNeeds(job.body);
    const condition = job.body.match(/^    if: \$\{\{ (.*) \}\}$/m)?.[1];
    if (
      dependencies.some((dependency) => jobResults[dependency]?.result !== 'success') ||
      (condition && !runInNewContext(condition, { needs: jobResults }))
    ) {
      jobResults[job.id] = { result: 'skipped', outputs: {} };
      continue;
    }
    let failed = false;
    for (const step of job.steps) {
      const stepCondition = step.condition ?? 'success()';
      const explicitStatus = /(?:success|failure|cancelled|always)\(/.test(stepCondition);
      const enabled =
        (!failed || explicitStatus) &&
        runInNewContext(stepCondition, {
          steps: results,
          needs: jobResults,
          github: { event_name: kind === 'content' ? 'workflow_dispatch' : 'push' },
          always: () => true,
          cancelled: () => false,
          failure: () => failed,
          success: () => !failed,
        });
      if (!enabled) {
        results[step.id] = { outcome: 'skipped', outputs: {} };
        continue;
      }
      attempted.push(step.id);
      const outcome = step.id === failingStep ? 'failure' : 'success';
      if (outcome === 'failure') failed = true;
      results[step.id] = {
        outcome,
        outputs:
          step.id === 'candidate'
            ? { kind }
            : step.id.endsWith('_latest')
              ? { deploy: String(!supersededGates.includes(step.id)) }
              : step.id === 'workers_deploy'
                ? { tag: kind === 'software' ? 'v1.12.0' : 'content-aaaaaaa' }
                : {},
      };
    }
    const outputs = job.body.match(/^    outputs:\n((?:^      \S.*\n)+)/m)?.[1] ?? '';
    jobResults[job.id] = {
      result: failed ? 'failure' : 'success',
      outputs: Object.fromEntries(
        [
          ...outputs.matchAll(
            /^      ([\w-]+): \$\{\{ (steps|needs)\.(\w+)\.(outcome|outputs\.([\w-]+)) \}\}$/gm,
          ),
        ].map(([, key, source, ref, property, output]) => [
          key,
          (source === 'steps'
            ? property === 'outcome'
              ? results[ref]?.outcome
              : results[ref]?.outputs[output]
            : jobResults[ref]?.outputs[output]) ?? '',
        ]),
      ),
    };
  }
  return {
    attempted,
    failed: Object.values(jobResults).some((job) => job.result === 'failure'),
    results,
    jobResults,
  };
}

describe('fixed-source 5-stage release wiring', () => {
  test('declares strict 5-stage sequential needs and single Cloudflare Workers target', () => {
    const declarations = [...template.split('\njobs:\n')[1].matchAll(/^  ([a-z0-9_]+):$/gm)].map(
      (match) => match[1],
    );
    expect(declarations).toEqual([...jobOrder, 'summary']);

    const expectedNeeds: Record<(typeof jobOrder)[number], string[]> = {
      admit: [],
      stage_preflight: ['admit'],
      verify_contracts: ['admit', 'stage_preflight'],
      verify_e2e: ['admit', 'stage_preflight'],
      verify_e2e_ai: ['admit', 'stage_preflight'],
      verify_lighthouse: ['admit', 'stage_preflight'],
      prepare: [
        'admit',
        'stage_preflight',
        'verify_contracts',
        'verify_e2e',
        'verify_e2e_ai',
        'verify_lighthouse',
      ],
      deploy_workers: ['prepare', 'stage_preflight'],
      refresh: ['prepare'],
    };

    for (const id of jobOrder) {
      expect(parseJobNeeds(jobs.find((job) => job.id === id)!.body), `${id} needs`).toEqual(
        expectedNeeds[id],
      );
    }

    expect(template).toContain('SITE_URL: https://sionrbot.xyz/');
    expect(template).not.toContain('build_pages');
    expect(template).not.toContain('github-pages');
    expect(template).not.toContain('pages: write');
    expect(template).not.toContain('id-token: write');
    expect(template).not.toContain('check-live-pages.ts');
    expect(template).not.toContain('verify-personal-pages.sh');
    expect(template).not.toContain('stage-personal-pages.py');
    expect(template).not.toContain('production-path');
    expect(template).not.toContain('./.github/actions/dependencies');
    expect(template).not.toContain('actions/setup-node');
  });

  test('publishes and deploys only after all sequential quality, test, build, and verification gates pass', () => {
    const result = execute();
    expect(result.failed).toBe(false);
    const publishedAt = result.attempted.indexOf('publish');
    for (const prerequisite of [
      'candidate',
      'quality_checks',
      'unit_tests',
      'production_build',
      'dist_upload',
      'workers_upload',
      'contracts_tests',
      'e2e_browsers',
      'e2e_suite',
      'ai_secret_check',
      'ai_browsers',
      'ai_suite',
      'lh_browsers',
      'lh_run',
      'sec_audit',
      'prepare_attempt',
    ]) {
      expect(result.attempted.indexOf(prerequisite), prerequisite).toBeGreaterThan(-1);
      expect(result.attempted.indexOf(prerequisite), prerequisite).toBeLessThan(publishedAt);
    }
    expect(result.attempted.indexOf('publish')).toBeLessThan(
      result.attempted.indexOf('workers_deploy'),
    );
    expect(result.attempted.indexOf('workers_deploy')).toBeLessThan(
      result.attempted.indexOf('workers_smoke'),
    );
  });

  test.each([
    'quality_checks',
    'unit_tests',
    'production_build',
    'dist_upload',
    'workers_upload',
    'contracts_tests',
    'e2e_browsers',
    'e2e_suite',
    'ai_secret_check',
    'ai_suite',
    'lh_run',
    'sec_audit',
    'prepare_attempt',
  ])('%s failure prevents publication and Workers deployment', (step) => {
    const result = execute(step);
    expect(result.failed).toBe(true);
    expect(result.attempted).not.toContain('publish');
    expect(result.attempted).not.toContain('workers_deploy');
    expect(result.attempted).not.toContain('workers_smoke');
  });

  test('superseded candidates skip Workers deployment and smoke while succeeding', () => {
    const result = execute(undefined, ['workers_latest']);
    expect(result.failed).toBe(false);
    expect(result.attempted).not.toContain('workers_deploy');
    expect(result.attempted).not.toContain('workers_smoke');
  });

  test('workers_deploy failure skips smoke and fails the run', () => {
    const result = execute('workers_deploy');
    expect(result.failed).toBe(true);
    expect(result.attempted).not.toContain('workers_smoke');
  });

  test('builds, verifies and transfers a single https://sionrbot.xyz/ Workers v1 prebuilt output', () => {
    const build = steps.find((step) => step.id === 'production_build')!.body;
    expect(build).toContain('SITE_URL: https://sionrbot.xyz/');
    expect(build).toMatch(
      /vp run --no-cache build\s+node scripts\/check-production-output\.ts dist "\$SITE_URL"\s+rm -rf \.cloudflare\/output\s+vp exec cf deploy \.\/dist --dry-run\s+test -d \.cloudflare\/output\/v1\s+vp exec cf deploy --prebuilt --dry-run/,
    );
    const distUpload = steps.find((step) => step.id === 'dist_upload')!.body;
    expect(distUpload).toContain(
      'name: release-dist-${{ github.run_id }}-${{ github.run_attempt }}',
    );
    expect(distUpload).toContain('path: dist/');

    const upload = steps.find((step) => step.id === 'workers_upload')!.body;
    const download = steps.find((step) => step.id === 'workers_download')!.body;
    expect(upload).toContain('path: .cloudflare/output/v1/');
    expect(download).toContain('path: .cloudflare/output/v1/');
    expect(download).toContain('artifact-ids: ${{ needs.prepare.outputs.workers-artifact }}');

    const deploy = steps.find((step) => step.id === 'workers_deploy')!.body;
    expect(deploy).toContain(
      'vp exec cf deploy --prebuilt --tag "$DEPLOY_TAG" --message "$DEPLOY_MESSAGE"',
    );
    expect(deploy).toContain('DEPLOY_TAG="$CANDIDATE_TAG"');
    expect(deploy).toContain('DEPLOY_TAG="content-${CANDIDATE_SHA:0:7}"');

    const smoke = steps.find((step) => step.id === 'workers_smoke')!.body;
    expect(smoke).toContain('node scripts/smoke-site.ts --check-headers https://sionrbot.xyz/');
  });

  test.each(['prepare', 'workers'])(
    '%s rejects deployment-only retries with stale outputs',
    (platform) => {
      const body = steps.find((step) => step.id === `${platform}_attempt`)!.body;
      const script = body
        .split('        run: |\n')[1]
        .split('\n')
        .map((line) => line.replace(/^          /, ''))
        .join('\n');
      const stale = spawnSync('sh', ['-e', '-c', script], {
        env: { ...process.env, PREPARED_ATTEMPT: '1', GITHUB_RUN_ATTEMPT: '2' },
        encoding: 'utf8',
      });
      expect(stale.status).toBe(1);
      expect(stale.stdout).toContain('Re-run all jobs');
      const current = spawnSync('sh', ['-e', '-c', script], {
        env: { ...process.env, PREPARED_ATTEMPT: '2', GITHUB_RUN_ATTEMPT: '2' },
      });
      expect(current.status).toBe(0);
    },
  );

  test('verify_e2e_ai fails fast without API key and runs blocking AI visual + live suites', () => {
    const secretStep = steps.find((step) => step.id === 'ai_secret_check')!.body;
    const script = secretStep
      .split('        run: |\n')[1]
      .split('\n')
      .map((line) => line.replace(/^          /, ''))
      .join('\n');
    const missing = spawnSync('bash', ['-e', '-c', script], {
      env: { ...process.env, GOOGLE_GENERATIVE_AI_API_KEY: '' },
      encoding: 'utf8',
    });
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain('GOOGLE_GENERATIVE_AI_API_KEY');

    const aiJob = jobs.find((job) => job.id === 'verify_e2e_ai')!.body;
    expect(aiJob).toContain('name: release-dist-${{ github.run_id }}-${{ github.run_attempt }}');
    expect(aiJob).toContain('uses: ./.github/actions/browsers');
    expect(aiJob).toContain('target: desktop,narrow');
    expect(aiJob).toContain('vp run test:e2e:ai --retries 1');
    expect(aiJob).toContain('vp run test:e2e:live:ci --retries 1');
    expect(aiJob).toContain('.e2e/results/');
    expect(aiJob).toContain('.e2e/runs/');
  });

  test('verify_e2e uses 7 shards without production-path and all jobs unify on setup-vp', () => {
    const browser = jobs.find((job) => job.id === 'verify_e2e')!.body;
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
      expect(browser).toContain(row);
    }
    expect(browser.match(/- variant:/g)).toHaveLength(expectedRows.length);
    expect(browser).toContain('uses: ./.github/actions/browsers');
    expect(steps.find((step) => step.id === 'e2e_suite')?.body).toContain(
      'vp run test:e2e --variant "$VARIANT" --target "$TARGET" --strict-cache "${extra[@]}"',
    );

    const lighthouse = jobs.find((job) => job.id === 'verify_lighthouse')!.body;
    expect(lighthouse).toContain('uses: ./.github/actions/browsers');
    for (const row of [
      "- preset: mobile\n            shard: '1/2'",
      "- preset: mobile\n            shard: '2/2'",
      "- preset: desktop\n            shard: '1/2'",
      "- preset: desktop\n            shard: '2/2'",
    ]) {
      expect(lighthouse).toContain(row);
    }
    expect(lighthouse.match(/- preset:/g)).toHaveLength(4);
    expect(lighthouse).toContain(
      'run: vp run lighthouse:ci --preset ${{ matrix.preset }} --shard ${{ matrix.shard }}',
    );

    const preflight = jobs.find((job) => job.id === 'stage_preflight')!.body;
    expect(preflight).toContain('run: vp run audit');

    for (const id of jobOrder) {
      expect(jobs.find((job) => job.id === id)!.body, id).toContain(`uses: ${SETUP_VP_REF}`);
    }
    const summaryJob = template.split('\n  summary:\n')[1]!;
    expect(summaryJob).not.toContain('actions/checkout');
    expect(summaryJob).not.toContain('setup-vp');
    expect(maintenance).toContain(`uses: ${SETUP_VP_REF}`);
    expect(maintenance).not.toContain('./.github/actions/dependencies');
    expect(jobs.find((job) => job.id === 'refresh')!.body).toContain('group: release-pr-release');
    expect(jobs.find((job) => job.id === 'refresh')!.body).toContain('node scripts/release.ts pr');
  });

  test('content runs all validation stages and Workers deployment without software publication or refresh', () => {
    const software = execute();
    const content = execute(undefined, [], 'content');
    expect(content.failed).toBe(false);
    expect(content.attempted).not.toContain('publish');
    expect(content.attempted).not.toContain('publish_checkout');
    expect(content.attempted).not.toContain('publish_setup_vp');
    expect(content.attempted).not.toContain('refresh_pr');
    for (const id of software.attempted.filter(
      (id) =>
        ![
          'publish',
          'publish_checkout',
          'publish_setup_vp',
          'refresh_checkout',
          'refresh_setup_vp',
          'refresh_pr',
        ].includes(id),
    )) {
      expect(content.attempted).toContain(id);
    }
    expect(content.attempted).toContain('admission');
    expect(content.attempted).toContain('workers_deploy');
    expect(content.attempted).toContain('workers_smoke');
    expect(jobs.find((job) => job.id === 'refresh')!.body).toContain(
      "if: ${{ needs.prepare.outputs.kind == 'software' }}",
    );
  });

  test.each(['candidate', 'quality_checks', 'production_build', 'ai_suite', 'lh_run', 'sec_audit'])(
    'content %s failure prevents Workers deployment',
    (step) => {
      const result = execute(step, [], 'content');
      expect(result.failed).toBe(true);
      expect(result.attempted).not.toContain('workers_deploy');
    },
  );

  test('admits only the release execution ref and live fixed input before running repository code', () => {
    const admit = jobs.find((job) => job.id === 'admit')!;
    expect(admit.steps[0].id).toBe('admission');
    const admission = admit.steps[0].body;
    expect(admission).toContain('refs/heads/release');
    expect(admission).toContain('^[a-f0-9]{40}$');
    expect(admission).toContain('"$CANDIDATE_SHA" != "$GITHUB_SHA"');
    expect(admission).toContain('/git/ref/heads/release');
    expect(admission).toContain('"$live_sha" != "$CANDIDATE_SHA"');
    expect(admit.steps.find((step) => step.id === 'checkout')!.body).toContain('fetch-depth: 0');
  });

  test.each([
    ['refs/heads/main', 'a'.repeat(40), 'a'.repeat(40)],
    ['refs/heads/release', 'main', 'a'.repeat(40)],
    ['refs/heads/release', 'b'.repeat(40), 'a'.repeat(40)],
    ['refs/heads/release', 'a'.repeat(40) + '\n', 'a'.repeat(40)],
  ])('rejects invalid dispatch before network access: %s / %s', (ref, input, executionSha) => {
    const script = steps
      .find((step) => step.id === 'admission')!
      .body.split('        run: |\n')[1]
      .split('          live_sha="$(curl')[0]
      .split('\n')
      .map((line) => line.replace(/^          /, ''))
      .join('\n');
    const result = spawnSync('bash', ['-e', '-c', script], {
      env: { ...process.env, GITHUB_REF: ref, CANDIDATE_SHA: input, GITHUB_SHA: executionSha },
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Content deployment requires');
  });

  test.each([
    [
      'content',
      {
        result: 'success',
        outputs: { gate: 'false', deploy: 'skipped', smoke: 'skipped', 'deploy-tag': '' },
      },
      'Software publication: not applicable (content)',
      '| cloudflare-workers (https://sionrbot.xyz/) | success | superseded; deployment skipped | skipped | skipped | none |',
      'gh workflow run rollback.yml -f version_ref=v1.12.0 -f reason="Describe incident"',
    ],
    [
      'software',
      {
        result: 'failure',
        outputs: { gate: 'true', deploy: 'success', smoke: 'failure', 'deploy-tag': 'v1.12.0' },
      },
      'Software publication: success',
      '| cloudflare-workers (https://sionrbot.xyz/) | failure | eligible | success | failure | v1.12.0 |',
      'gh workflow run rollback.yml -f version_ref=v1.12.0 -f reason="Describe incident"',
    ],
  ])(
    'summary distinguishes %s publication, Workers outcome, and rollback command',
    (kind, deployWorkers, expectedPub, expectedRow, expectedRollback) => {
      const block = template.split('      - id: delivery_summary\n')[1];
      const script = block
        .split("          node --input-type=module <<'NODE'\n")[1]
        .split('          NODE')[0]
        .split('\n')
        .map((line) => line.replace(/^          /, ''))
        .join('\n')
        .replace("import { appendFileSync } from 'node:fs';", '');
      let output = '';
      runInNewContext(script, {
        process: {
          env: {
            JOB_RESULTS: JSON.stringify({
              admit: {
                result: 'success',
                outputs: { version: '1.12.0', tag: 'v1.12.0', 'tag-sha': 'b'.repeat(40) },
              },
              stage_preflight: { result: 'success' },
              verify_contracts: { result: 'success' },
              verify_e2e: { result: 'success' },
              verify_e2e_ai: { result: 'success' },
              verify_lighthouse: { result: 'success' },
              prepare: {
                result: 'success',
                outputs: { publish: kind === 'software' ? 'success' : 'skipped' },
              },
              deploy_workers: deployWorkers,
              refresh: { result: kind === 'software' ? 'success' : 'skipped' },
            }),
            CANDIDATE_KIND: kind,
            CANDIDATE_SHA: 'a'.repeat(40),
            GITHUB_RUN_ID: '42',
            GITHUB_RUN_ATTEMPT: '2',
          },
        },
        appendFileSync: (_path: string, text: string) => {
          output += text;
        },
      });
      expect(output).toContain(expectedPub);
      expect(output).toContain(expectedRow);
      expect(output).toContain(expectedRollback);
      expect(output).toContain('Run / attempt: 42 / 2');
    },
  );

  test('Workers gate receives the prepared tag SHA and summary covers all jobs', () => {
    expect(steps.find((step) => step.id === 'workers_latest')!.body).toContain(
      'EXPECTED_TAG_SHA: ${{ needs.prepare.outputs.tag-sha }}',
    );
    expect(jobs.find((job) => job.id === 'deploy_workers')!.body).toContain(
      'smoke: ${{ steps.workers_smoke.outcome }}',
    );
    const summaryNeeds =
      template
        .split('\n  summary:\n')[1]!
        .match(/^\s+needs:\s*\[([\s\S]*?)\]/m)?.[1]
        .match(/[a-z0-9_]+/g) ?? [];
    expect(summaryNeeds).toEqual([...jobOrder]);
    expect(template).toContain("deployOut.gate === 'false' ? 'superseded; deployment skipped'");
    expect(template).toContain('not applicable (content)');
  });

  test('preserves the bounded native queue, push release trigger, and release-only environments', () => {
    expect(template).toContain(
      'group: release-production\n  queue: max\n  cancel-in-progress: false',
    );
    expect(maintenance).toContain('group: release-pr-release');
    expect(maintenance).toContain('node scripts/release.ts pr');
    expect(maintenance).toContain(
      'environment:\n      name: release-automation\n      deployment: false',
    );
    expect(template).toContain('on:\n  push:\n    branches: [release]\n  workflow_dispatch:');
    expect(template).not.toMatch(/^  pull_request:/m);
    expect(template).toContain("if: ${{ always() && needs.admit.result != 'skipped' }}");
    expect(jobs.find((job) => job.id === 'prepare')!.body).toContain(
      'environment:\n      name: release-automation\n      deployment: false',
    );
    expect(jobs.find((job) => job.id === 'refresh')!.body).toContain(
      'environment:\n      name: release-automation\n      deployment: false',
    );
    expect(jobs.find((job) => job.id === 'deploy_workers')!.body).toContain(
      'environment:\n      name: cloudflare-workers\n      url: https://sionrbot.xyz/',
    );
    expect(maintenance).toContain('branches: [release]');
    expect(maintenance).toContain('ref: release');
    expect(maintenance).toContain(
      "!startsWith(github.event.head_commit.message, 'chore(release): release ')",
    );
    expect(template).not.toContain('continue-on-error:');
    expect(template).toContain(
      "ref: ${{ github.event_name == 'workflow_dispatch' && inputs.sha || github.sha }}",
    );
  });
});
