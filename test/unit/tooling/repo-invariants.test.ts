import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, test } from 'vite-plus/test';
import {
  checkCommitFiles,
  checkE2E,
  checkLinks,
  checkMessages,
  checkStructure,
  checkStyles,
  checkWorkflow,
  checkWorkspace,
} from '../../../scripts/verify-static-invariants.ts';

describe('repository contracts', () => {
  const pkg = { devDependencies: { vite: 'catalog:', 'vite-plus': 'catalog:' } };
  const workspace = `packages: ['.']
pmOnFail: ignore
catalog: { vite: 'npm:@voidzero-dev/vite-plus-core@8.4.2000' }
overrides: { 'vite@*': 'catalog:' }`;
  test('requires single-root catalog pins without framework dependencies', () => {
    expect(checkWorkspace(pkg, workspace)).toEqual([]);
    expect(checkWorkspace(pkg, 'packages: [')).toEqual([expect.stringContaining('invalid YAML')]);
    expect(checkWorkspace({ ...pkg, dependencies: { react: '1' } }, workspace)).toEqual([
      'package.json: forbidden UI framework react',
    ]);
    expect(
      checkWorkspace(
        { devDependencies: { '@astrojs/vue': '1' } },
        "packages: ['.', 'workers/*']\nnodeVersion: 24\nruntimeOnFail: warn",
      ),
    ).toEqual([
      'package.json: forbidden UI framework @astrojs/vue',
      'package.json: vite must use catalog:',
      'package.json: vite-plus must use catalog:',
      'pnpm-workspace.yaml: packages must contain only "."',
      'pnpm-workspace.yaml: remove duplicate nodeVersion',
      'pnpm-workspace.yaml: remove duplicate runtimeOnFail',
      'pnpm-workspace.yaml: pmOnFail must be ignore',
      'pnpm-workspace.yaml: vite must alias vite-plus-core',
      'pnpm-workspace.yaml: vite@* must use catalog:',
    ]);
  });
  test('requires mirrored template entrypoints and restricts public assets and barrels', () => {
    const pages = { 'index.astro': "import Page from '../templates/Home.astro';\n<Page />" };
    const paths = ['public/_headers', 'public/favicon.svg'];
    expect(
      checkStructure(paths, {
        ...pages,
        'zh/index.astro': "import Page from '../../templates/Home.astro';\n<Page />",
      }),
    ).toEqual([]);
    expect(checkStructure([...paths, 'public/bad.js'], pages)).toEqual([
      'Unexpected public asset: public/bad.js',
      'Missing src/pages/zh/index.astro',
    ]);
    expect(
      checkStructure(['tailwind.config.js', 'src/components/ui/index.ts'], {
        'zh/a.astro': '<p>inline</p>',
      }),
    ).toEqual([
      'Missing public/_headers',
      'Unexpected Tailwind config: tailwind.config.js',
      'Component barrel: src/components/ui/index.ts',
      'Missing src/pages/a.astro',
      'src/pages/zh/a.astro: delegate to src/templates/',
    ]);
  });
  test('requires the PR template, commit checker and hook with the message file argument', () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'commit-files-'));
    expect(checkCommitFiles(dir.path)).toEqual([
      'Missing .github/PULL_REQUEST_TEMPLATE.md',
      'Missing scripts/check-commit-msg.ts',
      'Missing .vite-hooks/commit-msg',
    ]);
    mkdirSync(join(dir.path, '.vite-hooks'));
    writeFileSync(join(dir.path, '.vite-hooks/commit-msg'), 'node scripts/check-commit-msg.ts');
    expect(checkCommitFiles(dir.path)).toContainEqual(expect.stringContaining('must invoke'));
    expect(checkCommitFiles('.')).toEqual([]);
  });
  test('checks relative Markdown links including references and keeps targets in the repo', () => {
    const markdown = `[ok](../a%20b.md#top) [web](https://example.org) [top](#top) \`[code](missing.md)\`
~~~md
[example](missing.md)
~~~
[ref]: ../a%20b.md?q=1 "title"`;
    expect(checkLinks('docs/index.md', markdown, (path) => path === 'a b.md')).toEqual([]);
    expect(
      checkLinks(
        'README.md',
        '[bad](missing.md)\n[ref]: ../escape',
        (path) => path === '../escape',
      ),
    ).toEqual(['README.md: broken link missing.md', 'README.md: broken link ../escape']);
  });
  test('checks balanced Markdown destinations, titled links and referenced images', () => {
    const markdown = [
      '[guide](guide(1).md "author\'s guide")',
      '![image][photo]',
      '[outside](../escape.md (title))',
      '[invalid](bad%ZZ.md)',
      '',
      '[photo]: photo(2).png',
      '[unused]: guide(3).md',
    ].join('\n');
    const seen = new Set<string>();
    expect(
      checkLinks('README.md', markdown, (path) => {
        seen.add(path);
        return true;
      }),
    ).toEqual(['README.md: broken link ../escape.md', 'README.md: malformed link bad%ZZ.md']);
    expect(seen).toEqual(new Set(['guide(1).md', 'photo(2).png', 'guide(3).md']));
  });

  test('rejects whitespace-only messages after trimming', () => {
    expect(checkMessages('en', { one: ' text ', two: ' \n\t ' })).toEqual([
      'src/i18n/en.ts: blank message two',
    ]);
    expect(checkMessages('zh-Hans', { one: '你好' })).toEqual([]);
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
  test('rejects external, missing, or out-of-tree fonts and missing license attribution', () => {
    for (const resource of ['@import "https://example.org";', 'url(http://example.org/font)'])
      expect(check(css + resource)).toContain('External CSS resource');
    for (const url of ['../missing.woff2', '../assets/fonts/other.woff2'])
      expect(check(css.replace('../assets/fonts/demo.woff2', url))).toEqual([
        'Missing or nonlocal font: ' + url,
      ]);
    expect(checkStyles(css, fonts, '')).toEqual([
      'THIRD-PARTY-NOTICES.md: missing attribution for src/assets/fonts/OFL-demo.txt',
    ]);
    expect(checkStyles(css, fonts.slice(0, 1), '')).toEqual(['Missing OFL licenses']);
  });
});

describe('E2E sources', () => {
  const file = 'test/E2E/deterministic/demo.e2e.ts';
  test('checks all E2E files for direct browser driver dependencies', () => {
    expect(checkE2E('test/E2E/support/demo.ts', Buffer.from('playwright-core'))).toEqual([
      'test/E2E/support/demo.ts: playwright-core is forbidden in test/E2E',
    ]);
    expect(checkE2E('test/E2E/README.md', 'fetch()')).toEqual([]);
    expect(checkE2E('scripts/run-lighthouse.ts', 'playwright-core')).toEqual([]);
    expect(checkE2E('scripts/verify-ci-browsers.ts', 'playwright-core')).toEqual([]);
  });
  test('distinguishes top-level suites and request fixtures from nested calls and raw requests', () => {
    expect(checkE2E(file, "describe('desktop-only',()=>request.fetch('/')); // fetch()")).toEqual(
      [],
    );
    expect(
      checkE2E(
        file,
        "function nested(){\ndescribe('other-only',()=>{fetch('/'); viewportWidth(); navigator.userAgent; SEARCH_TEST_BASE;});}",
      ),
    ).toEqual([
      file + ': expected a top-level describe',
      file + ': unknown routing tag other-only',
      file + ': use the request fixture instead of raw fetch',
      file + ': do not sniff viewportWidth',
      file + ': do not sniff navigator.userAgent',
      file + ': obsolete SEARCH_TEST_BASE',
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

  test('allows schedule and AI command changes', () => {
    expect(
      checkWorkflow(
        'update-dependencies.yml',
        "on: {schedule: [{cron: '1 2 3 * *'}]}\n" + workflow,
      ),
    ).toEqual([]);
    expect(checkWorkflow('e2e-ai.yml', workflow + '\n      - run: vp run another-suite')).toEqual(
      [],
    );
  });

  test('requires the CI gate to collect results after upstream failures', () => {
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    expect(checkWorkflow('ci.yml', ci)).toEqual([]);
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
