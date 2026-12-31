import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isDeepStrictEqual, parseArgs } from 'node:util';

export const BRANCH_BY_TOOL = {
  pnpm: 'chore/update-pnpm',
  'vite-plus': 'chore/update-vite-plus',
} as const;
type Tool = keyof typeof BRANCH_BY_TOOL;
type Catalog = Record<'vite-plus' | 'vite' | 'vitest', string>;
type RegistryDoc = {
  'dist-tags': { latest: string };
  time: Record<string, string>;
  versions?: Record<string, { dependencies?: Record<string, string> }>;
};
const core = '@voidzero-dev/vite-plus-core';
const alias = `npm:${core}@`;
type CoupledName = typeof core | 'vitest' | 'tsrs';
type CoupledPackages = Partial<Record<CoupledName, Pick<RegistryDoc, 'time'>>>;
type Status = 'up-to-date' | 'cooldown' | 'update-available';

export function isStableExactSemver(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value);
}

function exact(value: unknown): string {
  if (!isStableExactSemver(value))
    throw new Error(`Expected an exact stable version, got ${String(value)}`);
  return value;
}

export function compareSemver(a: string, b: string): number {
  const right = exact(b).split('.');
  for (const [index, part] of exact(a).split('.').entries()) {
    const other = right[index]!;
    if (part !== other)
      return part.length === other.length
        ? part < other
          ? -1
          : 1
        : Math.sign(part.length - other.length);
  }
  return 0;
}

function publishTime(name: string, version: string, doc: Pick<RegistryDoc, 'time'>): number {
  const iso = doc.time?.[version];
  if (!iso) throw new Error(`Missing publish time for ${name}@${version}`);
  const ms = Date.parse(iso);
  if (
    !Number.isFinite(ms) ||
    new Date(ms).toISOString() !== iso.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z')
  ) {
    throw new Error(`Invalid ISO publish time for ${name}@${version}`);
  }
  return ms;
}

function coupledVersions(doc: RegistryDoc, version: string) {
  const deps = doc.versions?.[version]?.dependencies;
  if (!deps?.vite?.startsWith(alias) || !deps.vitest || !deps.tsrs) {
    throw new Error(`vite-plus@${version} must pin vite-plus-core, vitest and tsrs`);
  }
  return {
    [core]: exact(deps.vite.slice(alias.length)),
    vitest: exact(deps.vitest.replace(/^=/, '')),
    tsrs: exact(deps.tsrs.replace(/^=/, '')),
  };
}

export function evaluateCandidateRelease({
  tool,
  currentVersion,
  registryDoc,
  nowMs,
  cooldownMinutes = 1440,
  ignoreCooldown = false,
  coupledPackages = {},
}: {
  tool: Tool;
  currentVersion: string;
  registryDoc: RegistryDoc;
  nowMs: number;
  cooldownMinutes?: number;
  ignoreCooldown?: boolean;
  coupledPackages?: CoupledPackages;
}) {
  const targetVersion = exact(registryDoc['dist-tags']?.latest);
  let newest = publishTime(tool, targetVersion, registryDoc);
  const coupled = tool === 'vite-plus' ? coupledVersions(registryDoc, targetVersion) : undefined;
  if (coupled) {
    for (const name of [core, 'vitest', 'tsrs'] as const) {
      const doc = coupledPackages[name];
      if (doc) newest = Math.max(newest, publishTime(name, coupled[name], doc));
    }
  }
  let status: Status = 'update-available';
  if (compareSemver(targetVersion, currentVersion) <= 0) status = 'up-to-date';
  else if (!ignoreCooldown && nowMs - newest < cooldownMinutes * 60_000) status = 'cooldown';
  return {
    tool,
    currentVersion,
    targetVersion,
    status,
    catalog: coupled && {
      'vite-plus': targetVersion,
      vite: alias + coupled[core],
      vitest: coupled.vitest,
    },
    tsrs: coupled?.tsrs,
  };
}

function workspace(text: string) {
  const { parse } = createRequire(import.meta.url)('yaml') as typeof import('yaml');
  return parse(text) as { catalog: Catalog };
}

type Manifest = { packageManager: string; devDependencies: { tsrs: string } };

export function validatePackageJsonDiff(
  beforeText: string,
  afterText: string,
  tool: Tool,
  targetVersion: string,
  expectedTsrs?: string,
) {
  const expected = JSON.parse(beforeText) as Manifest;
  if (tool === 'pnpm') expected.packageManager = `pnpm@${exact(targetVersion)}`;
  else expected.devDependencies.tsrs = exact(expectedTsrs);
  if (!isDeepStrictEqual(expected, JSON.parse(afterText)))
    throw new Error('Unexpected package.json changes');
}

export function validateWorkspaceYamlDiff(
  beforeText: string,
  afterText: string,
  tool: Tool,
  expectedCatalog?: Catalog,
) {
  if (tool === 'pnpm') {
    if (beforeText !== afterText) throw new Error('pnpm must not change pnpm-workspace.yaml');
    return;
  }
  if (!expectedCatalog) throw new Error('Missing expected Vite+ catalog');
  const expected = workspace(beforeText);
  for (const key of ['vite-plus', 'vite', 'vitest'] as const)
    expected.catalog[key] = expectedCatalog[key];
  if (!isDeepStrictEqual(expected, workspace(afterText)))
    throw new Error('Unexpected pnpm-workspace.yaml changes');
}

type Entry = { path: string; mode: string };
export function validateChangedFiles(entries: Entry[], tool: Tool) {
  const allowed = new Set(['package.json', 'pnpm-lock.yaml']);
  if (tool === 'vite-plus') allowed.add('pnpm-workspace.yaml');
  for (const entry of entries) {
    if (!allowed.has(entry.path) || entry.mode !== '100644')
      throw new Error(`Unexpected change: ${entry.mode} ${entry.path}`);
  }
}

export function decideBranchAction(input: {
  hasOpenPr: boolean;
  existingPrTarget?: string;
  currentMainVersion: string;
  candidateStatus: Status;
  candidateTarget: string;
  hasHumanCommits: boolean;
  hasFileChanges: boolean;
  isConflicting: boolean;
}) {
  const { hasOpenPr, existingPrTarget, currentMainVersion, candidateStatus, candidateTarget } =
    input;
  if (input.hasHumanCommits) return 'skip-human-commits';
  if (hasOpenPr && existingPrTarget && compareSemver(existingPrTarget, currentMainVersion) <= 0)
    return 'close-obsolete-pr';
  if (candidateStatus === 'cooldown') return 'cooldown-skip';
  if (
    candidateStatus !== 'update-available' ||
    compareSemver(candidateTarget, currentMainVersion) <= 0
  )
    return 'noop';
  if (hasOpenPr && existingPrTarget && compareSemver(candidateTarget, existingPrTarget) < 0)
    return 'noop';
  if (!hasOpenPr) return 'create';
  return input.hasFileChanges || input.isConflicting ? 'refresh' : 'noop';
}

export function formatPrTitle(tool: Tool, targetVersion: string) {
  const title = `chore(tooling): upgrade ${tool} to ${exact(targetVersion)}`;
  if (title.length > 72) throw new Error('PR title exceeds 72 characters');
  return title;
}

export const RELEASE_REPO = { pnpm: 'pnpm/pnpm', 'vite-plus': 'voidzero-dev/vite-plus' };
type Toolchain = Record<string, string>;
type Release = { tag_name: string; body?: string | null };
export function renderPrBody({
  tool,
  currentVersion,
  targetVersion,
  releases,
  toolchainBefore = {},
  toolchainAfter = {},
}: {
  tool: Tool;
  currentVersion: string;
  targetVersion: string;
  releases: Release[];
  toolchainBefore?: Toolchain;
  toolchainAfter?: Toolchain;
}) {
  const lines = [
    '## What changed',
    '',
    '| Tool | Before | After |',
    '| --- | --- | --- |',
    `| ${tool} | ${currentVersion} | ${targetVersion} |`,
  ];
  if (tool === 'vite-plus') {
    for (const [name, before] of Object.entries(toolchainBefore)) {
      const after = toolchainAfter[name];
      if (name !== tool && isStableExactSemver(after) && before !== after)
        lines.push(`| ${name} | ${before} | ${after} |`);
    }
  }
  const url = `https://github.com/${RELEASE_REPO[tool]}/releases`;
  lines.push('', `[Releases](${url}) · \`${currentVersion}..${targetVersion}\``, '');
  const highlights = new Map<string, string>();
  for (const release of releases) {
    const version = release.tag_name.replace(/^v/, '');
    if (
      !isStableExactSemver(version) ||
      compareSemver(version, currentVersion) <= 0 ||
      compareSemver(version, targetVersion) > 0
    )
      continue;
    const first = release.body?.split(/\r?\n/).find((line) => line.trim() && !line.startsWith('#'));
    const highlight = first
      ?.replace(/^[-*]\s+/, '')
      .replaceAll('@', '@\u200b')
      .slice(0, 240);
    highlights.set(
      version,
      `- [${release.tag_name}](${url}/tag/${release.tag_name})${highlight ? ' ' + highlight : ''}`,
    );
  }
  if (!highlights.has(targetVersion))
    lines.push(`- [v${targetVersion}](${url}/tag/v${targetVersion})`);
  lines.push(
    ...Array.from(highlights.values()).slice(0, 10),
    '',
    '## Verification',
    '',
    'Sync locally with `git pull --ff-only && vp install --frozen-lockfile`.',
  );
  return lines.join('\n');
}

export function renderFailureIssueBody(input: {
  tool: Tool;
  targetVersion: string;
  stage: string;
  firstFailedAt: string;
  lastFailedAt: string;
  runUrl: string;
  artifactName: string;
  summary: string;
}) {
  return [
    `The ${input.stage} job failed for \`${input.tool}@${input.targetVersion}\`.`,
    '',
    input.summary,
    '',
    `- First failure: ${input.firstFailedAt}`,
    `- Latest failure: ${input.lastFailedAt}`,
    `- [Workflow run](${input.runUrl})`,
    `- Artifact: \`${input.artifactName}\``,
  ].join('\n');
}

function read(path: string) {
  return readFileSync(path, 'utf8');
}

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' });
}

export function inspectBranch(tool: Tool, botEmail?: string) {
  const ref = `refs/remotes/origin/${BRANCH_BY_TOOL[tool]}`;
  const head = git('for-each-ref', '--format=%(objectname)', ref).trim();
  if (!head) return { head, hasHumanCommits: false };
  const authors = git('log', '--format=%ae%n%ce', `origin/main..${head}`).trimEnd();
  const hasHumanCommits =
    authors !== '' &&
    authors
      .split('\n')
      .some((email) =>
        botEmail
          ? email !== botEmail
          : !/^\d+\+[\w-]+\[bot\]@users\.noreply\.github\.com$/.test(email),
      );
  return { head, hasHumanCommits };
}

export function readVersion(tool: Tool, ref?: string) {
  function file(path: string) {
    return ref ? git('show', `${ref}:${path}`) : read(path);
  }
  if (tool === 'vite-plus')
    return exact(workspace(file('pnpm-workspace.yaml')).catalog['vite-plus']);
  const pkg = JSON.parse(file('package.json')) as Manifest;
  return exact(/^pnpm@(.+)$/.exec(pkg.packageManager)?.[1]);
}

async function registry(name: string) {
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`npm returned ${response.status} for ${name}`);
  return (await response.json()) as RegistryDoc;
}

export async function resolveRelease(tool: Tool, ignoreCooldown = false) {
  const currentVersion = readVersion(tool);
  const registryDoc = await registry(tool);
  const coupledPackages: CoupledPackages = {};
  if (tool === 'vite-plus') {
    await Promise.all(
      ([core, 'vitest', 'tsrs'] as const).map(async (name) => {
        coupledPackages[name] = await registry(name);
      }),
    );
  }
  return evaluateCandidateRelease({
    tool,
    currentVersion,
    registryDoc,
    coupledPackages,
    nowMs: Date.now(),
    ignoreCooldown,
  });
}

function apply(tool: Tool, target: string) {
  function run(...args: string[]) {
    execFileSync('vp', args, { stdio: 'inherit' });
  }
  const before = read('package.json');
  if (tool === 'pnpm') {
    run('env', 'pin', `pnpm@${target}`, '--target', 'package-manager', '--force');
    const version = execFileSync('pnpm', ['--version'], { encoding: 'utf8' }).trim();
    if (version !== target) throw new Error(`Expected pnpm ${target}, got ${version}`);
  } else {
    run('migrate', '--no-interactive', '--no-hooks', '--no-agent', '--no-editor', '--strict');
    const installed = JSON.parse(read('node_modules/vite-plus/package.json')) as {
      version: string;
      dependencies: { tsrs: string };
    };
    if (installed.version !== target)
      throw new Error(`Expected vite-plus ${target}, got ${installed.version}`);
    const pkg = JSON.parse(read('package.json')) as Manifest;
    const tsrs = exact(installed.dependencies.tsrs.replace(/^=/, ''));
    if (pkg.devDependencies.tsrs !== tsrs) {
      pkg.devDependencies.tsrs = tsrs;
      writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
    }
  }
  if (tool === 'pnpm' || read('package.json') !== before) run('install', '--no-frozen-lockfile');
  run('install', '--frozen-lockfile');
  execFileSync('node', ['scripts/verify-release-pins.ts'], { stdio: 'inherit' });
}

function validateDiff(tool: Tool, target: string, base: string, catalog?: Catalog, tsrs?: string) {
  if (!/^[a-f0-9]{40}$/.test(base)) throw new Error('Expected a full base SHA');
  if (compareSemver(target, readVersion(tool, base)) <= 0)
    throw new Error('Expected a newer tool version');
  const raw = git('diff', '--raw', '--no-renames', '-z', base, '--').split('\0');
  const entries: Entry[] = [];
  for (let i = 0; i < raw.length - 1; i += 2) {
    entries.push({ mode: raw[i]!.split(' ')[1]!, path: raw[i + 1]! });
  }
  validateChangedFiles(entries, tool);
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z');
  if (untracked) throw new Error(`Unexpected untracked files: ${untracked}`);
  validatePackageJsonDiff(
    git('show', `${base}:package.json`),
    read('package.json'),
    tool,
    target,
    tsrs,
  );
  validateWorkspaceYamlDiff(
    git('show', `${base}:pnpm-workspace.yaml`),
    read('pnpm-workspace.yaml'),
    tool,
    catalog,
  );
}

async function main() {
  const string = { type: 'string' } as const;
  const {
    values,
    positionals: [command],
  } = parseArgs({
    allowPositionals: true,
    options: {
      tool: string,
      target: string,
      base: string,
      'github-output': string,
      'ignore-cooldown': { type: 'boolean' },
      'expected-vite': string,
      'expected-vitest': string,
      'expected-tsrs': string,
    },
  });
  if (command === 'render-pr-body' || command === 'render-failure-issue') {
    const input = readFileSync(0, 'utf8');
    console.log(
      command === 'render-pr-body'
        ? renderPrBody(JSON.parse(input))
        : renderFailureIssueBody(JSON.parse(input)),
    );
    return;
  }
  const tool = values.tool ?? 'all';
  if (command === 'check' && tool === 'all') {
    for (const name of ['pnpm', 'vite-plus'] as const) await check(name);
    return;
  }
  if (tool !== 'pnpm' && tool !== 'vite-plus') throw new Error('Select --tool pnpm or vite-plus');
  async function check(name: Tool) {
    const result = await resolveRelease(name, values['ignore-cooldown']);
    console.log(
      `${name} ${result.currentVersion} (latest ${result.targetVersion})  ${result.status}`,
    );
  }
  switch (command) {
    case 'check':
      return check(tool);
    case 'resolve': {
      const result = JSON.stringify(await resolveRelease(tool, values['ignore-cooldown']));
      console.log(result);
      if (values['github-output']) appendFileSync(values['github-output'], `result=${result}\n`);
      return;
    }
    case 'apply':
      return apply(tool, exact(values.target));
    case 'validate-diff': {
      const target = exact(values.target);
      const catalog =
        tool === 'vite-plus'
          ? {
              'vite-plus': target,
              vite: values['expected-vite'] ?? '',
              vitest: exact(values['expected-vitest']),
            }
          : undefined;
      if (catalog && !catalog.vite.startsWith(alias))
        throw new Error('Expected a Vite+ core alias');
      if (catalog) exact(catalog.vite.slice(alias.length));
      return validateDiff(tool, target, values.base ?? '', catalog, values['expected-tsrs']);
    }
    default:
      throw new Error(
        'Expected check, resolve, apply, validate-diff, render-pr-body or render-failure-issue',
      );
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
