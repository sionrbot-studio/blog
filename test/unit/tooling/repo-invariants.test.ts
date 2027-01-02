import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { parse } from 'yaml';
import * as toolchain from '../../../scripts/update-toolchain.ts';
import { describe, expect, test } from 'vite-plus/test';
import {
  checkLinks,
  checkStyles,
  checkWorkflow,
  checkWorkspace,
} from '../../../scripts/verify-static-invariants.ts';

describe('repository contracts', () => {
  test('requires the Vitest dependency and override to use the catalog', () => {
    const devDependencies = { vite: 'catalog:', 'vite-plus': 'catalog:', vitest: 'catalog:' };
    const workspace = {
      packages: ['.'],
      pmOnFail: 'ignore',
      catalog: { vite: 'npm:@voidzero-dev/vite-plus-core@8.4.5000' },
      overrides: { 'vite@*': 'catalog:', 'vitest@*': 'catalog:' },
    };
    const yaml = JSON.stringify(workspace);
    expect(checkWorkspace({ devDependencies }, yaml)).toEqual([]);
    expect(
      checkWorkspace({ devDependencies: { ...devDependencies, vitest: '5.1.2' } }, yaml),
    ).toEqual(['package.json: vitest must use catalog:']);
    workspace.overrides['vitest@*'] = '5.1.2';
    expect(checkWorkspace({ devDependencies }, JSON.stringify(workspace))).toEqual([
      'pnpm-workspace.yaml: vitest@* must use catalog:',
    ]);
  });

  test('checks relative, balanced, titled, and referenced Markdown links while rejecting escapes and malformed encodings', () => {
    const valid = `[ok](../a%20b.md#top) [web](https://example.org) [top](#top) \`[code](missing.md)\`
~~~md
[example](missing.md)
~~~
[ref]: ../a%20b.md?q=1 "title"`;
    expect(checkLinks('docs/index.md', valid, (path) => path === 'a b.md')).toEqual([]);

    const mixed = [
      '[guide](guide(1).md "author\'s guide")',
      '![image][photo]',
      '[missing](missing.md)',
      '[outside](../escape.md (title))',
      '[invalid](bad%ZZ.md)',
      '',
      '[photo]: photo(2).png',
      '[unused]: guide(3).md',
    ].join('\n');
    const seen = new Set<string>();
    expect(
      checkLinks('README.md', mixed, (path) => {
        if (path === 'missing.md') return false;
        seen.add(path);
        return true;
      }),
    ).toEqual([
      'README.md: broken link missing.md',
      'README.md: broken link ../escape.md',
      'README.md: malformed link bad%ZZ.md',
    ]);
    expect(seen).toEqual(new Set(['guide(1).md', 'photo(2).png', 'guide(3).md']));
  });
});

describe('design tokens and assets', () => {
  const tokens =
    '--color-background:#ffffff;--color-foreground:#000000;--color-primary:#111111;--color-muted:#222222;--color-border:#eeeeee;';
  const css = `@custom-variant dark (&:where(.dark, .dark *));
  @theme {${tokens}} @layer base { .dark {${tokens}} html { overflow-x: clip; } }
  @font-face { src: url('../assets/fonts/demo.woff2'); }
  .prose :where(p, h2):not(:where(.not-prose, .not-prose *)) {color: black;}`;
  const fonts = ['src/assets/fonts/demo.woff2', 'src/assets/fonts/OFL-demo.txt'];
  const check = (source: string) => checkStyles(source, fonts, 'OFL-demo.txt');

  test('requires matching hex colors and contrasts text with its own background', () => {
    expect(check(css)).toEqual([]);
    expect(check(css.replace('#222222', '#aaaaaa'))).toEqual([
      '@theme: --color-muted contrast below 4.5:1',
    ]);
    expect(check(css.replace('#111111', 'red'))).toEqual([
      '@theme: missing or invalid --color-primary (expected #rrggbb)',
    ]);
    expect(check(css.replace('.dark {', '.dark {--color-extra:#000000;'))).toEqual([
      '@theme: missing or invalid --color-extra (expected #rrggbb)',
    ]);
    expect(check('')).toEqual(
      expect.arrayContaining([
        'Missing @custom-variant dark',
        'Missing html overflow-x: clip',
        'Missing .woff2 references',
      ]),
    );
  });

  test('checks each selector inside layers, skipping comments and nested commas', () => {
    expect(
      check(
        css +
          `/* .prose a {} */ .prose aside {} @layer components {
      .prose p:not(:where(.not-prose, .not-prose *)), .prose aside p { color: red; }
    }`,
      ),
    ).toEqual([
      'Unguarded .prose selector: .prose aside',
      'Unguarded .prose selector: .prose aside p',
    ]);
  });

  test('rejects external, missing, or out-of-tree fonts', () => {
    for (const resource of ['@import "https://example.org";', 'url(http://example.org/font)'])
      expect(check(css + resource)).toContain('External CSS resource');
    for (const url of ['../missing.woff2', '../assets/fonts/other.woff2'])
      expect(check(css.replace('../assets/fonts/demo.woff2', url))).toEqual([
        'Missing or nonlocal font: ' + url,
      ]);
  });
});

describe('parsed Actions contracts', () => {
  const job = `runs-on: ubuntu-24.04
timeout-minutes: 3
steps:
  - uses: actions/checkout@${'a'.repeat(40)}
    with: { persist-credentials: false }`;
  const workflow = `permissions: { contents: read }
jobs:
  example:
    ${job.replaceAll('\n', '\n    ')}`;

  test('toolchain matrix results reach the notifier independently for each run attempt', () => {
    const file = 'update-toolchain.yml';
    const yaml = readFileSync(`.github/workflows/${file}`, 'utf8');
    expect(checkWorkflow(file, yaml)).toEqual([]);
    const { publish, notify } = parse(yaml).jobs;
    expect(publish).not.toHaveProperty('outputs');
    expect(publish.steps).toContainEqual(
      expect.objectContaining({
        uses: expect.stringMatching(/^actions\/upload-artifact@/),
        with: expect.objectContaining({
          name: 'publish-result-${{ matrix.tool }}-${{ github.run_attempt }}',
        }),
      }),
    );
    expect(notify.steps).toContainEqual(
      expect.objectContaining({
        uses: expect.stringMatching(/^actions\/download-artifact@/),
        with: expect.objectContaining({
          pattern: 'publish-result-*-${{ github.run_attempt }}',
          'merge-multiple': true,
        }),
      }),
    );
  });

  test('dispatch, matrices and branch refresh cover the same toolchain', () => {
    const { on, jobs } = parse(readFileSync('.github/workflows/update-toolchain.yml', 'utf8'));
    const tools = Object.keys(toolchain.BRANCH_BY_TOOL);
    expect(on.workflow_dispatch.inputs.tool.options).toEqual(['all', ...tools]);
    for (const job of [jobs.candidate, jobs.publish])
      expect(job.strategy.matrix.tool).toEqual(tools);
    for (const job of [jobs.resolve, jobs.publish]) {
      const refresh = job.steps.find(
        (step: { name?: string }) => step.name === 'Refresh toolchain branches',
      );
      expect(refresh.run).toContain(`tools=(${tools.join(' ')})`);
    }
  });

  test('Preview credentials exclude exactly the managed toolchain branches', () => {
    const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
    const cleanup = parse(readFileSync('.github/workflows/preview-cleanup.yml', 'utf8'));
    for (const condition of [ci.jobs.verify_preview.if, cleanup.jobs.cleanup.if]) {
      const excluded = Array.from(
        String(condition).matchAll(
          /github\.event\.pull_request\.head\.ref != '(chore\/update-[^']+)'/g,
        ),
        (match) => match[1],
      );
      expect(excluded.sort()).toEqual(Object.values(toolchain.BRANCH_BY_TOOL).sort());
      expect(condition).not.toMatch(/startsWith\([^)]*chore\/update-/i);
    }
  });

  test('Tuesday leaves all toolchain pins to the Thursday workflow', () => {
    const { jobs } = parse(readFileSync('.github/workflows/update-dependencies.yml', 'utf8'));
    const update = jobs.update.steps.find((step: { uses?: string }) =>
      step.uses?.startsWith('pnpm/update@'),
    );
    expect(update.with).toMatchObject({ 'update-pnpm': 'false', node: 'false' });
    const workspace = parse(readFileSync('pnpm-workspace.yaml', 'utf8'));
    expect(workspace.update.ignoreDeps).toEqual(
      expect.arrayContaining([
        'cf',
        'e2e',
        '@e2e-dev/web',
        '@e2e-dev/decision',
        'vite',
        'vite-plus',
        'vitest',
        'tsrs',
      ]),
    );
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(toolchain.isStableExactSemver(pkg.devDependencies['@e2e-dev/decision'])).toBe(true);
  });

  test('checks both Cloudflare dry runs against the built site without credentials', () => {
    const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
    const updater = parse(readFileSync('.github/workflows/update-toolchain.yml', 'utf8'));
    for (const job of [ci.jobs.verify_contracts, updater.jobs.candidate]) {
      const script = job.steps.find((step: { run?: string }) =>
        step.run?.includes('cf deploy'),
      ).run;
      expect(script).toMatch(
        /vp exec cf deploy \.\/dist --dry-run\s+test -d \.cloudflare\/output\/v1\s+vp exec cf deploy --prebuilt --dry-run/,
      );
      expect(JSON.stringify(job)).not.toContain('secrets.');
    }
  });

  test('isolates resolution failures while the remaining tools proceed', async () => {
    const { jobs } = parse(readFileSync('.github/workflows/update-toolchain.yml', 'utf8'));
    const plan = jobs.resolve.steps.find((step: { id?: string }) => step.id === 'plan').with.script;
    const notify = jobs.notify.steps.at(-1).with.script;
    const messages: string[] = [];
    const summary = { addRaw: (line: string) => messages.push(line), write() {} };
    const targetPins = { 'vite-plus': '1.12.0' };
    const e2e = { e2e: '0.26.1', '@e2e-dev/web': '0.17.2', '@e2e-dev/decision': '0.3.4' };
    const api = {
      ...toolchain,
      resolveRelease(tool: string) {
        if (tool === 'pnpm') throw new Error('npm unavailable');
        return {
          tool,
          status: 'update-available',
          currentVersion: '1.11.0',
          targetVersion: '1.12.0',
          currentPins: tool === 'e2e' ? e2e : { [tool]: '1.11.0' },
          targetPins: tool === 'e2e' ? { ...e2e, '@e2e-dev/web': '0.18.0' } : { [tool]: '1.12.0' },
        };
      },
      readLockedPlaywrightVersion: () => '1.60.0',
      inspectBranch: () => ({ head: '', hasHumanCommits: false }),
    };
    const context = { repo: { owner: 'owner', repo: 'blog' } };
    const decisions = await runInNewContext(`(async () => {\n${plan}\n})()`, {
      Error,
      context,
      process: { env: { TOOL: 'all' } },
      core: { summary: { addHeading: () => summary } },
      require: (name: string) =>
        name === 'node:child_process' ? { execFileSync: () => '{"nodes":[]}' } : api,
      github: { rest: { pulls: { list: () => ({ data: [] }) } } },
    });
    expect(decisions.pnpm).toEqual({
      tool: 'pnpm',
      status: 'resolve-failed',
      action: 'resolve-failed',
      error: 'npm unavailable',
      generate: false,
      publish: false,
    });
    for (const name of ['vite-plus', 'node', 'cf', 'e2e']) {
      expect(decisions[name]).toMatchObject({ action: 'create', generate: true, publish: true });
    }
    expect(decisions.e2e.playwrightBefore).toBe('1.60.0');
    expect(messages.join('\n')).toContain('@e2e-dev/web 0.17.2 → 0.18.0');
    expect(messages.join('\n')).toContain('npm unavailable');

    const events: string[] = [];
    const issues = {
      create({ title, body }: { title: string; body: string }) {
        events.push(title);
        expect(body).toContain('resolve job failed');
        expect(body).toContain('npm unavailable');
        expect(body).toContain('Artifact: N/A');
        expect(toolchain.parseFailureIssueTarget(body, 'pnpm')).toBeNull();
      },
      createComment() {},
      update({ state }: { state: string }) {
        events.push(state);
      },
    };
    const files = {
      existsSync: () => true,
      readFileSync: () => JSON.stringify({ result: 'resolved', pins: targetPins }),
    };
    await runInNewContext(`(async () => {\n${notify}\n})()`, {
      context,
      process: { env: { DECISIONS: JSON.stringify(decisions) } },
      core: { setFailed: (message: string) => events.push(message) },
      require: (name: string) => (name === 'node:fs' ? files : api),
      github: {
        rest: { issues },
        paginate: () => [
          {
            number: 1,
            title: 'Toolchain update failed: Vite+',
            body: 'Failed for vite-plus@1.12.0',
          },
        ],
      },
    });
    expect(events).toEqual(['Toolchain update failed: pnpm', 'closed', 'Failed to resolve: pnpm']);
  });

  test('only the toolchain notifier may write issues', () => {
    const file = 'update-toolchain.yml';
    const yaml = readFileSync(`.github/workflows/${file}`, 'utf8');
    const data = parse(yaml);
    expect(data.jobs.notify.permissions).toEqual({ issues: 'write' });
    expect(checkWorkflow('other.yml', yaml)).toContainEqual(
      expect.stringContaining('Unexpected permission: issues: write'),
    );
    for (const target of [data, data.jobs.resolve, data.jobs.candidate, data.jobs.publish]) {
      const permissions = target.permissions;
      target.permissions = { issues: 'write' };
      expect(checkWorkflow(file, JSON.stringify(data))).toContainEqual(
        expect.stringContaining('Unexpected permission: issues: write'),
      );
      target.permissions = permissions;
    }
  });

  test('validates real uses fields in workflows and composite actions, ignoring comments', () => {
    expect(checkWorkflow('example.yml', workflow + '\n# uses: actions/bad@main')).toEqual([]);
    expect(checkWorkflow('example.yml', workflow.replace('a'.repeat(40), 'main'))).toEqual([
      'example.yml: Unpinned action: actions/checkout@main',
    ]);
    expect(
      checkWorkflow('action.yml', 'runs: {using: composite, steps: [{uses: tool/run@v1}]}'),
    ).toEqual(['action.yml: Unpinned action: tool/run@v1']);
    expect(checkWorkflow('ci.yml', 'jobs: [')).toEqual([expect.stringContaining('invalid YAML')]);
    expect(checkWorkflow('ci.yml', 'jobs: 42')).toEqual([
      expect.stringContaining('invalid workflow'),
    ]);
  });

  test.each([
    ['timeout-minutes: 3', ''],
    ['ubuntu-24.04', 'ubuntu-latest'],
    ['persist-credentials: false', ''],
    ['persist-credentials: false', 'persist-credentials: true'],
    ['permissions: { contents: read }', ''],
    ['permissions: { contents: read }', 'permissions: write-all'],
    ['contents: read', 'contents: write'],
    ['example:', 'example:\n    permissions: { pull-requests: write }'],
  ])('rejects an unsafe workflow change to %s (%s)', (before, after) => {
    expect(checkWorkflow('new.yml', workflow.replace(before, after))).not.toEqual([]);
  });

  test('checks composite checkouts and forbids local actions in rollback', () => {
    expect(
      checkWorkflow(
        '.github/actions/new/action.yml',
        `runs: {using: composite, steps: [{uses: actions/checkout@${'a'.repeat(40)}}]}`,
      ),
    ).toEqual([expect.stringContaining('checkout must disable credential persistence')]);
    const local = workflow.replace(/actions\/checkout@a+/, './.github/actions/browsers');
    expect(checkWorkflow('example.yml', local)).toEqual([]);
    expect(checkWorkflow('rollback.yml', local)).toEqual([
      expect.stringContaining('Local action forbidden'),
    ]);
  });

  test('requires the CI gate to collect results after upstream failures', () => {
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    expect(checkWorkflow('ci.yml', workflow)).toContain('ci.yml: Missing ci_gate');
    const data = parse(ci);
    const gate = data.jobs.ci_gate;
    gate.needs.splice(gate.needs.indexOf('verify_preview'), 1);
    expect(checkWorkflow('ci.yml', JSON.stringify(data))).toContain(
      'ci.yml: ci_gate must require verify_preview',
    );
    gate.needs.push('verify_preview');
    const checkout = gate.steps.shift();
    expect(checkWorkflow('ci.yml', JSON.stringify(data))).toContainEqual(
      expect.stringContaining('ci_gate must evaluate'),
    );
    gate.steps.unshift(checkout);
    expect(
      checkWorkflow('ci.yml', ci.replace('node scripts/ci-gate.mjs', 'echo ok')),
    ).toContainEqual(expect.stringContaining('ci_gate must evaluate'));
    data.jobs.ci_gate.if = 'success()';
    expect(checkWorkflow('ci.yml', JSON.stringify(data))).toEqual([
      expect.stringContaining('ci_gate must evaluate'),
    ]);
    delete data.jobs.ci_gate.needs;
    expect(checkWorkflow('ci.yml', JSON.stringify(data))).toContain(
      'ci.yml: ci_gate must require stage_preflight',
    );
  });
});

describe('AI E2E secret check', () => {
  const workflow = parse(readFileSync('.github/workflows/e2e-ai.yml', 'utf8'));
  const step = workflow.jobs['e2e-ai'].steps.find((s: { id?: string }) => s.id === 'secret_check');
  test.each([
    ['sionrbot-studio/blog', 'push', 'key', 0, 'configured=true'],
    ['sionrbot-studio/blog', 'push', '', 1, '::error::'],
    ['sionrbot-studio/blog', 'workflow_dispatch', '', 1, '::error::'],
    ['fork/blog', 'push', '', 0, 'configured=false'],
    ['fork/blog', 'workflow_dispatch', 'key', 0, 'configured=false'],
  ])('%s on %s with key "%s"', (repository, event, key, status, output) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'secret-check-'));
    const file = join(dir.path, 'output');
    const result = spawnSync('bash', ['-e', '-c', step.run], {
      encoding: 'utf8',
      env: {
        GITHUB_REPOSITORY: repository,
        GITHUB_EVENT_NAME: event,
        GOOGLE_GENERATIVE_AI_API_KEY: key,
        GITHUB_OUTPUT: file,
      },
    });
    expect(result.status).toBe(status);
    if (status === 0) expect(readFileSync(file, 'utf8').trim()).toBe(output);
    else expect(result.stdout).toContain(output);
  });
});
