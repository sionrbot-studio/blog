import { existsSync, globSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path/posix';
import { isDeepStrictEqual } from 'node:util';
import { releaseVersionBranch } from './ci-fast-path.ts';
import { extractMarkdownTargets } from './markdown-targets.ts';
import ts from 'typescript';
import { parse } from 'yaml';
import { z } from 'zod';
import en from '../src/i18n/en.ts';
import zh from '../src/i18n/zh-Hans.ts';
import { DEFAULT_SITE_URL } from '../src/site-url.ts';
import { e2eRoutingTags } from '../test/E2E/support/e2e-targets.ts';

type Strings = Record<string, string>;

const frameworks = new Set([
  '@astrojs/react',
  '@astrojs/vue',
  '@astrojs/svelte',
  '@astrojs/solid-js',
  '@astrojs/preact',
  '@astrojs/alpinejs',
  '@astrojs/lit',
  'react',
  'react-dom',
  'vue',
  'svelte',
  'solid-js',
  'preact',
]);

export function checkWorkspace(
  pkg: { dependencies?: Strings; devDependencies?: Strings },
  yaml: string,
): string[] {
  const errors: string[] = [];
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    if (frameworks.has(name)) errors.push(`package.json: forbidden UI framework ${name}`);
  }
  for (const name of ['vite', 'vite-plus']) {
    if (pkg.devDependencies?.[name] !== 'catalog:')
      errors.push(`package.json: ${name} must use catalog:`);
  }
  let workspace;
  try {
    workspace = parse(yaml);
  } catch (error) {
    return [...errors, 'pnpm-workspace.yaml: invalid YAML: ' + String(error)];
  }
  if (!isDeepStrictEqual(workspace?.packages, ['.']))
    errors.push('pnpm-workspace.yaml: packages must contain only "."');
  for (const key of ['nodeVersion', 'runtimeOnFail']) {
    if (Object.hasOwn(workspace ?? {}, key))
      errors.push(`pnpm-workspace.yaml: remove duplicate ${key}`);
  }
  if (workspace?.pmOnFail !== 'ignore') errors.push('pnpm-workspace.yaml: pmOnFail must be ignore');
  if (!/^npm:@voidzero-dev\/vite-plus-core@.+/.test(workspace?.catalog?.vite))
    errors.push('pnpm-workspace.yaml: vite must alias vite-plus-core');
  if (workspace?.overrides?.['vite@*'] !== 'catalog:')
    errors.push('pnpm-workspace.yaml: vite@* must use catalog:');
  return errors;
}

export function checkStructure(paths: readonly string[], pages: Strings): string[] {
  const errors: string[] = [];
  if (!paths.includes('public/_headers')) errors.push('Missing public/_headers');
  for (const path of paths) {
    if (path.startsWith('tailwind.config.')) errors.push(`Unexpected Tailwind config: ${path}`);
    if (path.startsWith('public/') && !/^public\/(?:favicon\.(?:ico|png|svg)|_headers)$/.test(path))
      errors.push(`Unexpected public asset: ${path}`);
    if (/^src\/components\/(?:.*\/)?index\./.test(path)) errors.push(`Component barrel: ${path}`);
  }
  for (const [path, source] of Object.entries(pages)) {
    if (!path.endsWith('.astro') || /(?:^|\/)_/.test(path)) continue;
    const peer = path.startsWith('zh/') ? path.slice(3) : 'zh/' + path;
    if (!Object.hasOwn(pages, peer)) errors.push(`Missing src/pages/${peer}`);
    const template = /^import\s+(\w+)\s+from\s+['"]([^'"]+\.astro)['"]/m.exec(source);
    if (
      !template ||
      !join('src/pages', dirname(path), template[2]).startsWith('src/templates/') ||
      !new RegExp(`<${template[1]}[\\s/>]`).test(source)
    ) {
      errors.push(`src/pages/${path}: delegate to src/templates/`);
    }
  }
  return errors;
}

export function checkMessages(locale: string, messages: Strings): string[] {
  return Object.entries(messages)
    .filter(([, value]) => !value.trim())
    .map(([key]) => `src/i18n/${locale}.ts: blank message ${key}`);
}

export function checkLinks(
  file: string,
  markdown: string,
  exists: (path: string) => boolean,
): string[] {
  const errors: string[] = [];
  // Check standalone definitions even when authors omit the blank line before them.
  const text = markdown.replace(/\n(?=\[[^\]\n]+\]:)/g, '\n\n');
  for (const { target } of extractMarkdownTargets(text, 'definitions')) {
    if (!target || /^(?:[a-z][\w+.-]*:|\/)/i.test(target)) continue;
    let path: string;
    try {
      path = join(dirname(file), decodeURIComponent(target));
    } catch {
      errors.push(file + ': malformed link ' + target);
      continue;
    }
    if (path === '..' || path.startsWith('../') || !exists(path))
      errors.push(`${file}: broken link ${target}`);
  }
  return errors;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function selectors(header: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < header.length; i++) {
    if (header[i] === '(' || header[i] === '[') depth++;
    if (header[i] === ')' || header[i] === ']') depth--;
    if (header[i] === ',' && depth === 0) {
      parts.push(header.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...parts, header.slice(start).trim()];
}

export function checkStyles(source: string, fonts: readonly string[], notices: string): string[] {
  const errors: string[] = [];
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const modes = ['@theme', '.dark'].map((mode) => {
    const block =
      css.match(new RegExp(`(?:^|[{};])\\s*${RegExp.escape(mode)}\\s*\\{([^}]*)}`))?.[1] ?? '';
    return {
      mode,
      tokens: new Map(
        [...block.matchAll(/--color-([\w-]+)\s*:\s*([^;]+);/g)].map(([, key, value]) => [
          key,
          value.trim(),
        ]),
      ),
    };
  });
  const keys = new Set([
    'background',
    'foreground',
    'muted',
    'border',
    'primary',
    ...modes.flatMap(({ tokens }) => [...tokens.keys()]),
  ]);
  for (const { mode, tokens } of modes) {
    const hex = /^#[a-f\d]{6}$/i;
    for (const key of keys) {
      if (!hex.test(tokens.get(key) ?? ''))
        errors.push(`${mode}: missing or invalid --color-${key} (expected #rrggbb)`);
    }
    const bg = tokens.get('background');
    if (!bg || !hex.test(bg)) continue;
    for (const key of ['foreground', 'muted', 'primary']) {
      const fg = tokens.get(key);
      if (!fg || !hex.test(fg)) continue;
      const a = luminance(bg) + 0.05;
      const b = luminance(fg) + 0.05;
      if (Math.max(a, b) / Math.min(a, b) < 4.5)
        errors.push(`${mode}: --color-${key} contrast below 4.5:1`);
    }
  }
  if (!/@custom-variant\s+dark\s+\(&:where\(\.dark,\s*\.dark \*\)\);/.test(css))
    errors.push('Missing @custom-variant dark');
  if (!/\bhtml\s*\{[^}]*\boverflow-x:\s*clip\s*;/.test(css))
    errors.push('Missing html overflow-x: clip');
  for (const [, header] of css.matchAll(/([^{};]+)\{/g)) {
    for (const selector of selectors(header.replace(/\s+/g, ' '))) {
      if (
        /\.prose(?![\w-])[^ >]*[ >]/.test(selector) &&
        !/:not\(:where\(\.not-prose,\s*\.not-prose \*\)\)(?:::?[\w-]+)*$/.test(selector)
      )
        errors.push(`Unguarded .prose selector: ${selector}`);
    }
  }
  if (/(?:@import\s*|url\(\s*)['"]?(?:https?:)?\/\//i.test(css))
    errors.push('External CSS resource');
  const urls = [...css.matchAll(/url\(\s*['"]?([^'")]+?\.woff2)(?:[?#][^'")]*)?['"]?\s*\)/gi)];
  if (!urls.length) errors.push('Missing .woff2 references');
  for (const [, url] of urls) {
    const path = normalize('src/styles/' + url);
    if (!path.startsWith('src/assets/fonts/') || !fonts.includes(path))
      errors.push(`Missing or nonlocal font: ${url}`);
  }
  const licenses = fonts.filter((path) => /\/OFL-.*\.txt$/.test(path));
  if (!licenses.length) errors.push('Missing OFL licenses');
  for (const path of licenses) {
    if (!notices.includes(path.split('/').at(-1)!))
      errors.push(`THIRD-PARTY-NOTICES.md: missing attribution for ${path}`);
  }
  return errors;
}

export function checkE2E(file: string, content: string | Buffer): string[] {
  const errors: string[] = [];
  if (!file.startsWith('test/E2E/')) return [];
  if (content.includes('playwright-core'))
    errors.push(`${file}: playwright-core is forbidden in test/E2E`);
  if (!file.startsWith('test/E2E/deterministic/') || !file.endsWith('.e2e.ts')) return errors;
  const spec = ts.createSourceFile(file, content.toString(), ts.ScriptTarget.Latest);
  if (
    !spec.statements.some(
      (s) =>
        ts.isExpressionStatement(s) &&
        ts.isCallExpression(s.expression) &&
        s.expression.expression.getText(spec) === 'describe',
    )
  )
    errors.push(`${file}: expected a top-level describe`);
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(spec);
      if (['fetch', 'window.fetch', 'globalThis.fetch'].includes(callee))
        errors.push(`${file}: use the request fixture instead of raw fetch`);
      if (/(?:^|\.)viewportWidth$/.test(callee)) errors.push(`${file}: do not sniff viewportWidth`);
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ['navigator', 'window.navigator', 'globalThis.navigator'].includes(
        node.expression.getText(spec),
      ) &&
      node.name.text === 'userAgent'
    )
      errors.push(`${file}: do not sniff navigator.userAgent`);
    if (ts.isIdentifier(node) && node.text === 'SEARCH_TEST_BASE')
      errors.push(`${file}: obsolete SEARCH_TEST_BASE`);
    if (
      ts.isStringLiteral(node) &&
      /^(?:[\w-]+-only|desktop-or-webkit)$/.test(node.text) &&
      !e2eRoutingTags.some((tag) => tag === node.text)
    )
      errors.push(`${file}: unknown routing tag ${node.text}`);
    ts.forEachChild(node, visit);
  }
  visit(spec);
  return errors;
}

const fields = z.record(z.string(), z.unknown());
const stepSchema = z.object({
  id: z.string().optional(),
  uses: z.string().optional(),
  run: z.string().optional(),
  if: z.string().optional(),
  env: fields.default({}),
  with: fields.default({}),
});
const jobSchema = z.looseObject({
  steps: z.array(stepSchema).default([]),
  uses: z.string().optional(),
  needs: z.union([z.string(), z.array(z.string())]).optional(),
  if: z.string().optional(),
  env: fields.default({}),
  outputs: fields.default({}),
  strategy: z.object({ matrix: fields }).optional(),
});
const workflowSchema = z.looseObject({
  jobs: z.record(z.string(), jobSchema),
  on: z
    .looseObject({
      push: fields.nullish(),
      pull_request: fields.nullish(),
      merge_group: fields.nullish(),
      repository_dispatch: fields.nullish(),
      workflow_dispatch: fields.nullish(),
      schedule: z.array(fields).optional(),
    })
    .default({}),
  env: fields.default({}),
  concurrency: fields.optional(),
});
type Workflow = z.infer<typeof workflowSchema>;
type Step = z.infer<typeof stepSchema>;

const setupVp = 'voidzero-dev/setup-vp';
const browsers = './.github/actions/browsers';
const ciNeeds: Record<string, string[]> = {
  stage_preflight: [],
  verify_contracts: ['stage_preflight'],
  verify_e2e: ['stage_preflight'],
  verify_lighthouse: ['stage_preflight'],
  verify_preview: ['stage_preflight'],
  ci_gate: ['stage_preflight', 'verify_contracts', 'verify_e2e', 'verify_lighthouse'],
};
const e2eRows = [
  { variant: 'default', target: 'desktop' },
  { variant: 'default', target: 'narrow' },
  { variant: 'default', target: 'webkit', shard: '1/2' },
  { variant: 'default', target: 'webkit', shard: '2/2' },
  { variant: 'i18n', target: 'desktop,narrow,webkit' },
  { variant: 'rendering', target: 'desktop,narrow,webkit' },
];
const lighthouseRows = ['mobile', 'desktop'].flatMap((preset) =>
  ['1/2', '2/2'].map((shard) => ({ preset, shard })),
);
const previewCondition = `github.event.pull_request.head.repo.full_name == github.repository && !(github.base_ref == 'main' && github.head_ref == '${releaseVersionBranch}')`;
const fullScope = "needs.stage_preflight.outputs.scope == 'full'";
const read = { contents: 'read' };
const ciRead = { ...read, actions: 'read' };
const workflowPermissions: Record<string, Strings> = {
  'ci.yml': ciRead,
  'pr-title.yml': { ...read, 'pull-requests': 'read' },
  'update-dependencies.yml': {},
  'audit-dependencies.yml': {},
};
const ciPermissions: Record<string, Strings> = {
  stage_preflight: { ...ciRead, 'pull-requests': 'read' },
  verify_preview: { ...read, 'pull-requests': 'write' },
};

function action(steps: Step[], name: string) {
  return steps.find((step) => step.uses?.split('@')[0] === name);
}

function commands(steps: Step[]) {
  return steps.flatMap(
    (s) =>
      s.run
        ?.split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#')) ?? [],
  );
}

function checkPins(file: string, entries: Pick<Step, 'uses'>[]): string[] {
  return entries.flatMap(({ uses: ref }) => {
    if (!ref) return [];
    if (ref.startsWith('./')) {
      return file === 'rollback.yml' ? [`Local action forbidden on historical tags: ${ref}`] : [];
    }
    return /@[a-f\d]{40}$/.test(ref) ? [] : [`Unpinned action: ${ref}`];
  });
}

function checkBrowserSetup(steps: Step[], composite: boolean): string[] {
  const errors: string[] = [];
  const script = commands(steps).join('\n');
  if (
    /mcr\.microsoft\.com\/playwright|ci-playwright-images|\b(?:dockerd|docker (?:exec|pull|run))\b|version !== ['"]\d+\.\d+\.\d+['"]/.test(
      script,
    )
  )
    errors.push('Use host browsers resolved from the lockfile');
  if (!composite) {
    if (!action(steps, browsers) || script.includes('e2e-web install'))
      errors.push(`Delegate browser installation to ${browsers}`);
    return errors;
  }
  if (/\bruby\b/.test(script)) errors.push('Use Node to resolve browser pins');
  for (const command of [
    'resolveLockedPlaywrightVersion',
    'bash scripts/ci-install-webkit-deps.sh build',
    'bash scripts/ci-install-webkit-deps.sh apply',
    'bash scripts/ci-install-chromium-font.sh',
    'vp exec e2e-web install',
    'vp exec node scripts/verify-ci-browsers.ts',
    'host --from-lockfile --target "$TARGET"',
    '--check-launch',
  ]) {
    if (!script.includes(command)) errors.push(`Missing browser setup: ${command}`);
  }
  const cache = action(steps, 'actions/cache')?.with;
  if (
    cache?.path !== '~/.cache/ms-playwright' ||
    !String(cache.key).includes('steps.meta.outputs.pw_version')
  )
    errors.push('Missing versioned Playwright cache');
  const key = action(steps, 'actions/cache/restore')?.with.key;
  if (
    key !==
    "webkit-sysroot-v1-${{ runner.os }}-${{ runner.arch }}-ubuntu-24.04-${{ steps.meta.outputs.image }}-${{ hashFiles('scripts/ci-install-webkit-deps.sh') }}"
  )
    errors.push('Invalid WebKit sysroot cache key');
  return errors;
}

function checkCI(workflow: Workflow): string[] {
  const errors: string[] = [];
  const { jobs, on } = workflow;
  if (!isDeepStrictEqual(Object.keys(jobs).sort(), Object.keys(ciNeeds).sort()))
    errors.push('Unexpected CI job set');
  if (
    !isDeepStrictEqual(on.merge_group, { types: ['checks_requested'], branches: ['main'] }) ||
    !('pull_request' in on) ||
    !('workflow_dispatch' in on) ||
    Object.values(on).some(
      (event) =>
        event && typeof event === 'object' && ('paths' in event || 'paths-ignore' in event),
    )
  )
    errors.push('Invalid CI triggers or path filters');
  for (const [name, expected] of Object.entries(ciNeeds)) {
    const job = jobs[name];
    if (!job) continue;
    const { steps } = job;
    const needs = [job.needs ?? []].flat().sort();
    if (!isDeepStrictEqual(needs, expected.toSorted()))
      errors.push(`${name}.needs must be [${expected.join(', ')}]`);
    if (name === 'ci_gate') {
      const gate = steps.find((s) => s.run?.includes('node --input-type=module'));
      if (
        job.if !== '${{ !cancelled() }}' ||
        gate?.env.JOB_RESULTS !== '${{ toJSON(needs) }}' ||
        gate.env.CI_SCOPE !== '${{ needs.stage_preflight.outputs.scope }}' ||
        gate.env.EVENT_NAME !== '${{ github.event_name }}' ||
        steps.some((s) => s.uses)
      )
        errors.push('ci_gate must evaluate all required results without actions');
      continue;
    }
    const checkout = action(steps, 'actions/checkout')?.with;
    const setup = action(steps, setupVp)?.with;
    if (
      checkout?.['fetch-depth'] !== 0 ||
      checkout.filter !== 'blob:none' ||
      setup?.cache !== true ||
      setup['cache-toolchain'] !== true
    )
      errors.push(`${name}: expected filtered full checkout and cached setup-vp`);
    if (action(steps, 'actions/setup-node') || action(steps, './.github/actions/dependencies'))
      errors.push(`${name}: use setup-vp only`);
    const condition =
      name === 'verify_preview'
        ? fullScope + " && github.event_name == 'pull_request' && " + previewCondition
        : name === 'stage_preflight'
          ? undefined
          : fullScope;
    if (job.if?.replace(/\s+/g, ' ') !== condition) errors.push(`${name}: invalid scope condition`);
    if (['verify_contracts', 'verify_lighthouse', 'verify_preview'].includes(name)) {
      const dist = action(steps, 'actions/download-artifact')?.with;
      if (
        dist?.name !== '${{ needs.stage_preflight.outputs.dist-artifact }}' ||
        dist.path !== 'dist/'
      )
        errors.push(`${name}: missing preflight dist artifact`);
    }
    const shell = commands(steps);
    if (shell.some((line) => /\b(?:ci-scope|release-gate)\.ts\b/.test(line)))
      errors.push(name + ': obsolete CI scope script');
    function requireCommand(command: string) {
      if (!shell.includes(command)) errors.push(`${name}: missing command ${command}`);
    }
    const browser = action(steps, browsers)?.with;
    const matrix = job.strategy?.matrix;
    switch (name) {
      case 'stage_preflight': {
        const artifact = 'ci-dist-${{ github.run_id }}-${{ github.run_attempt }}';
        const upload = action(steps, 'actions/upload-artifact');
        if (
          job.outputs.scope !== '${{ steps.scope.outputs.scope }}' ||
          !steps.some((s) => s.id === 'scope' && s.run === 'node scripts/ci-fast-path.ts')
        )
          errors.push('Invalid preflight scope output');
        if (
          job.outputs['dist-artifact'] !== artifact ||
          upload?.with.name !== artifact ||
          upload.with.path !== 'dist/' ||
          upload.with['if-no-files-found'] !== 'error' ||
          upload.if !== "steps.scope.outputs.scope == 'full'"
        )
          errors.push('Invalid preflight artifact upload');
        for (const command of [
          'vp run --no-cache quality',
          'vp run --no-cache test:unit',
          'vp run --no-cache test:property',
          'vp run --no-cache test:unit:tz',
          'vp run audit',
        ])
          requireCommand(command);
        for (const command of [
          'vp run --no-cache build',
          `node scripts/check-production-output.ts dist ${DEFAULT_SITE_URL}`,
        ]) {
          if (
            !steps.some((s) => s.run === command && s.if === "steps.scope.outputs.scope == 'full'")
          )
            errors.push(`Missing full-scope command ${command}`);
        }
        break;
      }
      case 'verify_contracts':
        if (!isDeepStrictEqual(matrix, { shard: [1, 2] }))
          errors.push('Invalid contracts shard matrix');
        requireCommand('vp run test:build:ci --shard=${{ matrix.shard }}/2');
        if (!steps.some((s) => s.run === 'vp run links:check:ci' && s.if === 'matrix.shard == 1'))
          errors.push('Run link checks on shard 1');
        if (!action(steps, 'actions/upload-artifact')) errors.push('Missing contract diagnostics');
        break;
      case 'verify_e2e': {
        if (!isDeepStrictEqual(matrix, { include: e2eRows })) errors.push('Invalid E2E matrix');
        if (
          job['timeout-minutes'] !== 20 ||
          job.env.E2E_TELEMETRY_DISABLED !== '1' ||
          browser?.target !== '${{ matrix.target }}' ||
          browser['save-webkit-cache'] !== "${{ matrix.variant == 'rendering' }}"
        )
          errors.push('Invalid E2E browser settings');
        const runner = steps.find((s) => s.run?.includes('vp run test:e2e'));
        if (
          runner?.env.SHARD !== '${{ matrix.shard }}' ||
          runner.env.CHANGED_SINCE !==
            "${{ github.event_name == 'pull_request' && format('origin/{0}', github.base_ref) || '' }}"
        )
          errors.push('Invalid E2E shard or change filter');
        requireCommand('extra+=(--shard "$SHARD")');
        requireCommand('extra+=(--changed-since "$CHANGED_SINCE" --pass-with-no-tests)');
        requireCommand(
          'vp run test:e2e --variant "$VARIANT" --target "$TARGET" --strict-cache "${extra[@]}"',
        );
        if (
          shell.some((s) => s.includes('--timings')) ||
          !shell.some((s) => s.includes('$GITHUB_STEP_SUMMARY')) ||
          !steps.some(
            (s) =>
              s.uses?.startsWith('actions/upload-artifact@') &&
              String(s.with.path).includes('report.json'),
          )
        )
          errors.push('Expected E2E report and summary without timings');
        break;
      }
      case 'verify_lighthouse':
        if (!isDeepStrictEqual(matrix, { include: lighthouseRows }))
          errors.push('Invalid Lighthouse matrix');
        if (
          browser?.target !== 'desktop' ||
          action(steps, 'actions/upload-artifact')?.with.path !== '.lighthouseci/'
        )
          errors.push('Missing Lighthouse browser or diagnostics');
        requireCommand(
          'vp run lighthouse:ci --preset ${{ matrix.preset }} --shard ${{ matrix.shard }}',
        );
        break;
      case 'verify_preview':
        if (
          browser?.target !== 'desktop' ||
          !shell.some((s) => s.includes('X-Robots-Tag: noindex')) ||
          !shell.some((s) =>
            s.includes('vp exec cf previews deploy ./dist --preview-name "pr-${PR_NUMBER}"'),
          ) ||
          !String(action(steps, 'actions/github-script')?.with.script).includes(
            '<!-- sionrbot-preview-url -->',
          )
        )
          errors.push('Invalid PR preview deployment or comment');
        requireCommand('node scripts/smoke-site.ts --check-headers "$PREVIEW_URL"');
        requireCommand('vp run verify:preview:browser "$PREVIEW_URL"');
    }
  }
  return errors;
}

function checkSupportingWorkflow(file: string, workflow: Workflow): string[] {
  const { jobs, on, env, concurrency } = workflow;
  const errors: string[] = [];
  if (file === 'deploy-site.yml') {
    const inputs = on.workflow_dispatch?.inputs as Record<string, { default?: string }> | undefined;
    if (
      !isDeepStrictEqual(Object.keys(on).sort(), ['repository_dispatch', 'workflow_dispatch']) ||
      inputs?.code_ref?.default !== 'latest' ||
      inputs.content_ref?.default !== 'main' ||
      !isDeepStrictEqual(on.repository_dispatch?.types, ['content-publish']) ||
      !isDeepStrictEqual(concurrency, { group: 'release-production', 'cancel-in-progress': false })
    )
      errors.push('Invalid deployment triggers, defaults or concurrency');
    const resolve = jobs.resolve?.steps.find((s) => s.id === 'resolve_refs');
    if (
      resolve?.env.CONFIGURED_CONTENT_REPO !==
        "${{ vars.CONTENT_REPO || 'sionrbot-studio/content' }}" ||
      !resolve.run?.includes('repos/${GITHUB_REPOSITORY}/releases/latest')
    )
      errors.push('Resolve the latest stable release and standalone content');
    const build = jobs.build_site?.steps ?? [];
    const deploy = jobs.deploy_workers?.steps ?? [];
    if (
      !action(build, setupVp) ||
      !action(deploy, setupVp) ||
      !isDeepStrictEqual(jobs.deploy_workers?.environment, {
        name: 'cloudflare-workers',
        url: DEFAULT_SITE_URL,
      })
    )
      errors.push('Missing deployment environment or setup-vp');
    if (
      commands([...build, ...deploy, ...(jobs.resolve?.steps ?? [])]).some((line) =>
        /refs\/heads\/release|release-please--branches--release/.test(line),
      )
    )
      errors.push('Obsolete release branch');
    const buildCommands = commands(build);
    const deployCommands = commands(deploy);
    for (const command of [
      'node scripts/content.ts check --dir "$PWD/.content-src"',
      'CONTENT_DIR="$PWD/.content-src" vp run --no-cache build',
      'node scripts/check-production-output.ts dist "$SITE_URL"',
      'vp run links:check:ci',
      'vp exec cf deploy ./dist --dry-run',
      'vp exec cf deploy --prebuilt --dry-run',
    ]) {
      if (!buildCommands.includes(command)) errors.push(`build_site: missing command ${command}`);
    }
    for (const command of [
      'vp exec cf deploy --prebuilt --tag "$DEPLOY_TAG" --message "$DEPLOY_MESSAGE"',
      `node scripts/smoke-site.ts --check-headers ${DEFAULT_SITE_URL}`,
    ]) {
      if (!deployCommands.includes(command))
        errors.push(`deploy_workers: missing command ${command}`);
    }
  }
  if (file === 'preview-cleanup.yml') {
    const cleanup = jobs.cleanup;
    if (
      !isDeepStrictEqual(on.pull_request?.types, ['closed']) ||
      cleanup?.if?.replace(/\s+/g, ' ') !== previewCondition
    )
      errors.push('Invalid preview cleanup trigger or guard');
    const steps = cleanup?.steps ?? [];
    const script = commands(steps).join('\n');
    if (
      !action(steps, setupVp) ||
      !script.includes(
        'vp exec cf previews delete "pr-${PR_NUMBER}" --worker sionrbot-blog --force',
      ) ||
      !script.includes('not found|does not exist|404|no preview')
    )
      errors.push('Missing idempotent preview deletion');
  }
  if (file === 'e2e-ai.yml') {
    const steps = jobs['e2e-ai']?.steps ?? [];
    if (
      !Array.isArray(on.push?.paths) ||
      !on.push.paths.includes('test/E2E/**') ||
      env.E2E_TELEMETRY_DISABLED !== '1' ||
      !action(steps, setupVp) ||
      action(steps, browsers)?.with.target !== 'desktop,narrow'
    )
      errors.push('Invalid AI E2E triggers or browser setup');
    if (!commands(steps).includes('vp run build')) errors.push('Build before AI E2E');
    for (const command of [
      'vp run test:e2e:live:ci --no-cache --timings .e2e/timings-ai.json',
      'vp run test:e2e:ai --no-cache',
    ]) {
      if (
        !steps.some(
          (s) =>
            s.run === command &&
            s.env.GOOGLE_GENERATIVE_AI_API_KEY === '${{ secrets.GOOGLE_GENERATIVE_AI_API_KEY }}',
        )
      )
        errors.push(`Missing AI step or API key: ${command}`);
    }
    for (const path of ['report.json', 'results/']) {
      if (
        !steps.some(
          (s) =>
            s.uses?.startsWith('actions/upload-artifact@') && String(s.with.path).includes(path),
        )
      )
        errors.push(`Missing AI artifact ${path}`);
    }
  }
  if (file === 'update-dependencies.yml' || file === 'audit-dependencies.yml') {
    const audit = file === 'audit-dependencies.yml';
    const job = jobs[audit ? 'audit' : 'update'];
    const steps = job?.steps ?? [];
    const token = action(steps, 'actions/create-github-app-token')?.with;
    const update = action(steps, 'pnpm/update')?.with;
    if (
      !isDeepStrictEqual(on.schedule, [{ cron: audit ? '0 19 * * *' : '0 18 * * 1' }]) ||
      concurrency?.['cancel-in-progress'] !== false ||
      job?.if !== "github.repository == 'sionrbot-studio/blog'"
    )
      errors.push('Invalid dependency schedule or repository guard');
    if (
      env.GIT_CONFIG_COUNT !== '1' ||
      env.GIT_CONFIG_KEY_0 !== 'core.hooksPath' ||
      env.GIT_CONFIG_VALUE_0 !== '/dev/null' ||
      !action(steps, setupVp)
    )
      errors.push('Disable local hooks and use setup-vp');
    if (
      token?.['client-id'] !== '${{ vars.PNPM_UPDATE_APP_CLIENT_ID }}' ||
      'app-id' in token ||
      token['permission-contents'] !== 'write' ||
      token['permission-pull-requests'] !== 'write' ||
      token['permission-workflows'] !== (audit ? undefined : 'write')
    )
      errors.push('Invalid dependency app permissions');
    if (
      update?.['update-deps'] !== (audit ? 'audit' : 'latest') ||
      update.changesets !== false ||
      update['pr-title'] !==
        (audit ? 'fix(deps): update vulnerable dependencies' : 'chore(deps): update dependencies')
    )
      errors.push('Invalid pnpm/update settings');
    if (audit) {
      if (update?.['audit-fix'] !== 'both' || 'verify' in update)
        errors.push('Invalid dependency audit options');
    } else {
      if (
        env.SITE_URL !== DEFAULT_SITE_URL ||
        update?.['github-actions'] !== true ||
        'post-update' in update ||
        'nodeVersion' in update
      )
        errors.push('Invalid dependency update options');
      const verify = String(update?.verify)
        .split('\n')
        .map((s) => s.trim());
      for (const task of ['quality', 'test:unit', 'test:property', 'build']) {
        if (!verify.includes('vp run --no-cache ' + task))
          errors.push(`Missing dependency verification: ${task}`);
      }
    }
  }
  return errors;
}

export function checkWorkflow(path: string, yaml: string): string[] {
  const file = path.split('/').at(-1)!;
  let data: unknown;
  try {
    data = parse(yaml);
  } catch (error) {
    return [`${path}: invalid YAML: ${String(error)}`];
  }
  if (file === 'action.yml') {
    const result = z
      .object({ runs: z.object({ steps: z.array(stepSchema).default([]) }) })
      .safeParse(data);
    if (!result.success) return [`${path}: invalid action steps`];
    const { steps } = result.data.runs;
    const errors = checkPins(file, steps);
    if (path.endsWith('browsers/action.yml')) errors.push(...checkBrowserSetup(steps, true));
    return errors.map((e) => `${path}: ${e}`);
  }
  const result = workflowSchema.safeParse(data);
  if (!result.success) return [`${path}: invalid workflow: ${z.prettifyError(result.error)}`];
  const workflow = result.data;
  const jobs = Object.values(workflow.jobs);
  const steps = jobs.flatMap((job) => job.steps);
  const errors = checkPins(file, [...jobs, ...steps]);
  if (
    ['ci.yml', 'deploy-site.yml', 'rollback.yml', 'e2e-ai.yml'].includes(file) &&
    workflow.env.SITE_URL !== DEFAULT_SITE_URL
  )
    errors.push('Incorrect workflow SITE_URL');
  const permissions = workflowPermissions[file] ?? read;
  if (!isDeepStrictEqual(workflow.permissions, permissions))
    errors.push('Invalid workflow permissions');
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (!job.uses && job['runs-on'] !== 'ubuntu-24.04')
      errors.push(`${name}: expected ubuntu-24.04`);
    if (
      !job.uses &&
      (!Number.isInteger(job['timeout-minutes']) || Number(job['timeout-minutes']) <= 0)
    )
      errors.push(`${name}: invalid timeout-minutes`);
    if (
      ['ci.yml', 'preview-cleanup.yml', 'e2e-ai.yml', 'update-snapshots.yml'].includes(file) &&
      job.steps.some(
        (step) =>
          step.uses?.startsWith('actions/checkout@') && step.with['persist-credentials'] !== false,
      )
    ) {
      errors.push(`${name}: checkout must disable credential persistence`);
    }
    const expected = file === 'ci.yml' ? (ciPermissions[name] ?? permissions) : permissions;
    if (!isDeepStrictEqual(job.permissions ?? permissions, expected))
      errors.push(`${name}: invalid permissions`);
  }
  if (['ci.yml', 'e2e-ai.yml', 'update-snapshots.yml'].includes(file)) {
    errors.push(...checkBrowserSetup(steps, false));
    if (
      jobs.some((job) => job.container || job.services) ||
      steps.some((step) => step.uses?.startsWith('docker://'))
    )
      errors.push('Browser jobs must run on the host');
  }
  errors.push(...(file === 'ci.yml' ? checkCI(workflow) : checkSupportingWorkflow(file, workflow)));
  return errors.map((e) => `${path}: ${e}`);
}

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative('.', join(entry.parentPath.replaceAll('\\', '/'), entry.name)));
}

async function main() {
  const readText = (file: string) => readFileSync(file, 'utf8');
  const pages = Object.fromEntries(
    files('src/pages')
      .filter((path) => path.endsWith('.astro'))
      .map((path) => [relative('src/pages', path), readText(path)]),
  );
  const errors = [
    ...checkWorkspace(JSON.parse(readText('package.json')), readText('pnpm-workspace.yaml')),
    ...checkStructure([...readdirSync('.'), ...files('public'), ...files('src/components')], pages),
    ...checkMessages('en', en),
    ...checkMessages('zh-Hans', zh),
    ...checkStyles(
      readText('src/styles/global.css'),
      files('src/assets/fonts'),
      readText('THIRD-PARTY-NOTICES.md'),
    ),
  ];
  const { default: config } = await import('../vite.config.ts');
  const quality = config.run?.tasks?.quality;
  if (!Array.isArray(quality) || !quality.includes('node scripts/verify-release-pins.ts'))
    errors.push('quality must verify release toolchain pins');
  for (const file of ['AGENTS.md', 'README.md', 'THIRD-PARTY-NOTICES.md', 'test/E2E/README.md']) {
    errors.push(...checkLinks(file, readText(file), existsSync));
  }
  const e2e = files('test/E2E');
  if (
    e2e.filter((f) => f.startsWith('test/E2E/deterministic/') && f.endsWith('.e2e.ts')).length < 9
  )
    errors.push('Expected at least nine deterministic E2E specs');
  for (const file of e2e) errors.push(...checkE2E(file, readFileSync(file)));
  for (const file of [
    'scripts/ci-playwright-images.py',
    '.github/workflows/warm-ci-cache.yml',
    '.github/actions/dependencies/action.yml',
    '.github/workflows/release.yml',
    '.github/dependabot.yml',
  ]) {
    if (existsSync(file)) errors.push(`Obsolete file: ${file}`);
  }
  for (const file of [
    'scripts/ci-install-webkit-deps.sh',
    'scripts/ci-install-chromium-font.sh',
    '.github/actions/browsers/action.yml',
    ...[
      'ci',
      'deploy-site',
      'preview-cleanup',
      'e2e-ai',
      'update-snapshots',
      'update-dependencies',
      'audit-dependencies',
    ].map((name) => `.github/workflows/${name}.yml`),
  ]) {
    if (!existsSync(file)) errors.push(`Missing ${file}`);
  }
  for (const path of globSync(['.github/workflows/*.yml', '.github/actions/*/action.yml']))
    errors.push(...checkWorkflow(path, readText(path)));
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('Static invariants passed.');
  }
}

if (import.meta.main) await main();
