import { existsSync, globSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path/posix';
import { isDeepStrictEqual } from 'node:util';
import { extractMarkdownTargets } from './markdown-targets.ts';
import ts from 'typescript';
import { parse } from 'yaml';
import { z } from 'zod';
import en from '../src/i18n/en.ts';
import zh from '../src/i18n/zh-Hans.ts';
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
  for (const name of ['vite', 'vite-plus', 'vitest']) {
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
  for (const key of ['vite@*', 'vitest@*']) {
    if (workspace?.overrides?.[key] !== 'catalog:')
      errors.push(`pnpm-workspace.yaml: ${key} must use catalog:`);
  }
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

export function checkCommitFiles(root: string): string[] {
  const errors: string[] = [];
  const hook = '.vite-hooks/commit-msg';
  const command = 'node scripts/check-commit-msg.ts "$1"';
  for (const file of ['.github/PULL_REQUEST_TEMPLATE.md', 'scripts/check-commit-msg.ts', hook]) {
    const path = join(root, file);
    if (!existsSync(path)) errors.push(`Missing ${file}`);
    else if (file === hook && readFileSync(path, 'utf8').trim() !== command)
      errors.push(`${hook} must invoke ${command}`);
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
const stepSchema = z.looseObject({
  uses: z.string().optional(),
  run: z.string().optional(),
  env: fields.default({}),
  with: fields.default({}),
});
const jobSchema = z.looseObject({
  steps: z.array(stepSchema).default([]),
  uses: z.string().optional(),
  needs: z.union([z.string(), z.array(z.string())]).optional(),
  if: z.string().optional(),
  permissions: fields.optional(),
});
const workflowSchema = z.object({
  jobs: z.record(z.string(), jobSchema),
  permissions: fields,
});

function checkSteps(
  file: string,
  steps: { uses?: string; with?: Record<string, unknown> }[],
): string[] {
  const errors: string[] = [];
  for (const { uses, with: inputs } of steps) {
    if (!uses) continue;
    if (uses.startsWith('./')) {
      if (file === 'rollback.yml')
        errors.push(`Local action forbidden on historical tags: ${uses}`);
      continue;
    }
    if (!/^[^@]+@[a-f\d]{40}$/i.test(uses)) errors.push(`Unpinned action: ${uses}`);
    if (/^actions\/checkout@/i.test(uses) && inputs?.['persist-credentials'] !== false)
      errors.push('checkout must disable credential persistence');
  }
  return errors;
}

function checkPermissions(permissions: Record<string, unknown>, job?: string): string[] {
  return Object.entries(permissions).flatMap(([scope, level]) => {
    if (level === 'none' || level === 'read') return [];
    if (level === 'write') {
      if (job === 'ci.yml#verify_preview' && scope === 'pull-requests') return [];
      if (job === 'update-toolchain.yml#notify' && scope === 'issues') return [];
    }
    return [`Unexpected permission: ${scope}: ${String(level)}`];
  });
}

function checkGate(jobs: z.infer<typeof workflowSchema>['jobs']): string[] {
  const gate = jobs.ci_gate;
  if (!gate) return ['Missing ci_gate'];
  const needs = new Set([gate.needs ?? []].flat());
  const errors: string[] = [];
  for (const name of [
    'stage_preflight',
    'verify_contracts',
    'verify_e2e',
    'verify_lighthouse',
    'verify_preview',
  ]) {
    if (!jobs[name] || !needs.has(name)) errors.push(`ci_gate must require ${name}`);
  }
  if (
    !/^(?:\$\{\{\s*)?(?:!cancelled|always)\(\)(?:\s*\}\})?$/.test(gate.if ?? '') ||
    gate['continue-on-error'] ||
    !gate.steps.some(
      (step) =>
        step.uses?.startsWith('actions/checkout@') && step.with['persist-credentials'] === false,
    ) ||
    !gate.steps.some(
      (step) =>
        step.run?.trim() === 'node scripts/ci-gate.mjs' &&
        step.if === undefined &&
        !step['continue-on-error'] &&
        step.env.JOB_RESULTS === '${{ toJSON(needs) }}' &&
        step.env.CI_SCOPE === '${{ needs.stage_preflight.outputs.scope }}' &&
        step.env.EVENT_NAME === '${{ github.event_name }}' &&
        step.env.PREVIEW_EXPECTED === jobs.verify_preview?.if,
    )
  )
    errors.push('ci_gate must evaluate all required results even after failures');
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
  if (file === 'action.yml' && !path.includes('/workflows/')) {
    const result = z.object({ runs: z.object({ steps: z.array(stepSchema) }) }).safeParse(data);
    if (!result.success) return [`${path}: invalid action steps`];
    return checkSteps(file, result.data.runs.steps).map((error) => `${path}: ${error}`);
  }
  const result = workflowSchema.safeParse(data);
  if (!result.success) return [`${path}: invalid workflow: ${z.prettifyError(result.error)}`];
  const { jobs, permissions } = result.data;
  const errors = checkPermissions(permissions);
  for (const [name, job] of Object.entries(jobs)) {
    if (job.permissions) errors.push(...checkPermissions(job.permissions, `${file}#${name}`));
    if (job['runs-on'] !== 'ubuntu-24.04') errors.push(`${name}: expected ubuntu-24.04`);
    if (!Number.isInteger(job['timeout-minutes']) || Number(job['timeout-minutes']) <= 0)
      errors.push(`${name}: invalid timeout-minutes`);
    errors.push(...checkSteps(file, [job, ...job.steps]));
  }
  if (file === 'ci.yml') errors.push(...checkGate(jobs));
  return errors.map((error) => `${path}: ${error}`);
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
    ...checkCommitFiles('.'),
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
  if (!existsSync('.github/workflows/ci.yml')) errors.push('Missing .github/workflows/ci.yml');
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
