import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isDeepStrictEqual, parseArgs } from 'node:util';

export const PACKAGES_BY_TOOL = {
  pnpm: ['pnpm'],
  'vite-plus': ['vite-plus'],
  node: ['node'],
  cf: ['cf'],
  e2e: ['e2e', '@e2e-dev/web', '@e2e-dev/decision'],
} as const;
export type AllTool = keyof typeof PACKAGES_BY_TOOL;
type PackageName = (typeof PACKAGES_BY_TOOL)[AllTool][number];
export type ToolPins = Record<string, string>;

export const ISSUE_TITLE_BY_TOOL = {
  pnpm: 'Toolchain update failed: pnpm',
  'vite-plus': 'Toolchain update failed: Vite+',
  node: 'Toolchain update failed: Node.js',
  cf: 'Toolchain update failed: Cloudflare CLI',
  e2e: 'Toolchain update failed: E2E',
} satisfies Record<AllTool, string>;

export const BRANCH_BY_TOOL = {
  pnpm: 'chore/update-pnpm',
  'vite-plus': 'chore/update-vite-plus',
  node: 'chore/update-node',
  cf: 'chore/update-cf',
  e2e: 'chore/update-e2e',
} as const satisfies Record<AllTool, string>;
type Tool = AllTool;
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

export function comparePins(current: ToolPins, target: ToolPins) {
  const names = Object.keys(current);
  if (
    !names.length ||
    names.length !== Object.keys(target).length ||
    names.some((name) => !Object.hasOwn(target, name))
  )
    throw new Error('Expected identical, non-empty pin sets');
  const changes = names.map((name) => compareSemver(target[name]!, current[name]!));
  const newer = changes.includes(1);
  const older = changes.includes(-1);
  if (older && newer) return 'mixed';
  if (older) return 'downgrade';
  return newer ? 'upgrade' : 'equal';
}

export function pinsSatisfiedBy(target: ToolPins, current: ToolPins) {
  const relation = comparePins(current, target);
  return relation === 'equal' || relation === 'downgrade';
}

function publishTime(name: string, version: string, iso: string | undefined): number {
  if (!iso) throw new Error(`Missing publish time for ${name}@${version}`);
  const ms = Date.parse(iso);
  if (
    typeof iso !== 'string' ||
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

type ReleaseOptions = {
  nowMs: number;
  cooldownMinutes?: number;
  ignoreCooldown?: boolean;
  coupledPackages?: CoupledPackages;
};

type NodeEntry = { version: string; date: string; lts: string | false };

function latestLts(entries: NodeEntry[]) {
  let latest: { version: string; date: string } | undefined;
  for (const entry of entries) {
    if (typeof entry.lts !== 'string' || !entry.lts.length) continue;
    const version = entry.version.replace(/^v/, '');
    if (!isStableExactSemver(version)) continue;
    if (!latest || compareSemver(version, latest.version) > 0)
      latest = { version, date: entry.date };
  }
  if (!latest) throw new Error('No stable Node.js LTS release found');
  return latest;
}

function releaseStatus(
  currentPins: ToolPins,
  targetPins: ToolPins,
  published: number,
  { nowMs, cooldownMinutes = 1440, ignoreCooldown = false }: ReleaseOptions,
): Status {
  if (comparePins(currentPins, targetPins) !== 'upgrade') return 'up-to-date';
  return !ignoreCooldown && nowMs - published < cooldownMinutes * 60_000
    ? 'cooldown'
    : 'update-available';
}

export function evaluateNodeRelease({
  currentVersion,
  indexEntries,
  releasePublishedAt,
  ...options
}: ReleaseOptions & {
  currentVersion: string;
  indexEntries: NodeEntry[];
  releasePublishedAt?: string | null;
}) {
  const { version: targetVersion, date } = latestLts(indexEntries);
  if (releasePublishedAt == null && !/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error('Invalid Node.js release date');
  const published = publishTime(
    'node',
    targetVersion,
    releasePublishedAt ?? `${date}T23:59:59.000Z`,
  );
  const currentPins: ToolPins = { node: currentVersion };
  const targetPins: ToolPins = { node: targetVersion };
  return {
    tool: 'node' as const,
    currentVersion,
    targetVersion,
    currentPins,
    targetPins,
    status: releaseStatus(currentPins, targetPins, published, options),
  };
}

export function evaluateMultiPackageRelease({
  currentPins,
  registryDocs,
  coupledPackages = {},
  ...options
}: ReleaseOptions & {
  currentPins: ToolPins;
  registryDocs: Record<string, RegistryDoc>;
}) {
  let newest = -Infinity;
  const targetPins: ToolPins = {};
  for (const [name, current] of Object.entries(currentPins)) {
    const doc = registryDocs[name];
    if (!doc) throw new Error(`Missing registry metadata for ${name}`);
    const version = exact(doc['dist-tags']?.latest);
    const published = publishTime(name, version, doc.time?.[version]);
    targetPins[name] = version;
    // Validate every timestamp, but unchanged members do not restart the cooldown.
    if (version !== current) newest = Math.max(newest, published);
  }
  const vitePlus = targetPins['vite-plus'];
  const coupled = vitePlus ? coupledVersions(registryDocs['vite-plus']!, vitePlus) : undefined;
  if (coupled) {
    for (const name of [core, 'vitest', 'tsrs'] as const) {
      const doc = coupledPackages[name];
      if (!doc) throw new Error(`Missing registry metadata for ${name}`);
      newest = Math.max(newest, publishTime(name, coupled[name], doc.time?.[coupled[name]]));
    }
  }
  return {
    currentPins,
    targetPins,
    status: releaseStatus(currentPins, targetPins, newest, options),
    catalog: coupled && {
      'vite-plus': vitePlus!,
      vite: alias + coupled[core],
      vitest: coupled.vitest,
    },
    tsrs: coupled?.tsrs,
  };
}

export function evaluateCandidateRelease({
  tool,
  currentVersion,
  registryDoc,
  ...options
}: ReleaseOptions & {
  tool: Tool;
  currentVersion: string;
  registryDoc: RegistryDoc;
}) {
  const release = evaluateMultiPackageRelease({
    ...options,
    currentPins: { [tool]: currentVersion },
    registryDocs: { [tool]: registryDoc },
  });
  return { ...release, tool, currentVersion, targetVersion: release.targetPins[tool]! };
}

function workspace(text: string) {
  const { parse } = createRequire(import.meta.url)('yaml') as typeof import('yaml');
  return parse(text) as { catalog: Catalog };
}

type Manifest = {
  packageManager: string;
  devEngines: { runtime: { version: string } };
  devDependencies: Record<string, string>;
};

function targetPinsFor(tool: Tool, target: ToolPins | string): ToolPins {
  const pins = typeof target === 'string' ? { [tool]: target } : target;
  const names = PACKAGES_BY_TOOL[tool];
  if (
    !pins ||
    Object.keys(pins).length !== names.length ||
    !names.every((name) => Object.hasOwn(pins, name))
  )
    throw new Error(`Expected target pins for ${names.join(', ')}`);
  for (const name of names) exact(pins[name]);
  return pins;
}

export function validatePackageJsonDiff(
  beforeText: string,
  afterText: string,
  tool: Tool,
  target: ToolPins | string,
  expectedTsrs?: string,
) {
  const pins = targetPinsFor(tool, target);
  const expected = JSON.parse(beforeText) as Manifest;
  if (tool === 'pnpm') expected.packageManager = `pnpm@${pins.pnpm}`;
  else if (tool === 'vite-plus') expected.devDependencies.tsrs = exact(expectedTsrs);
  else if (tool === 'node') expected.devEngines.runtime.version = pins.node!;
  else Object.assign(expected.devDependencies, pins);
  if (!isDeepStrictEqual(expected, JSON.parse(afterText)))
    throw new Error('Unexpected package.json changes');
}

export function validateWorkspaceYamlDiff(
  beforeText: string,
  afterText: string,
  tool: Tool,
  expectedCatalog?: Catalog,
) {
  if (tool !== 'vite-plus') {
    if (beforeText !== afterText) throw new Error(`${tool} must not change pnpm-workspace.yaml`);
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
  const allowed = new Set(['package.json']);
  if (tool !== 'node') allowed.add('pnpm-lock.yaml');
  if (tool === 'vite-plus') allowed.add('pnpm-workspace.yaml');
  for (const entry of entries) {
    if (!allowed.has(entry.path) || entry.mode !== '100644')
      throw new Error(`Unexpected change: ${entry.mode} ${entry.path}`);
  }
}

export function decideBranchAction(input: {
  hasOpenPr: boolean;
  existingPrPins?: ToolPins;
  currentMainPins: ToolPins;
  candidateStatus: Status;
  candidateTargetPins: ToolPins;
  hasHumanCommits: boolean;
  hasFileChanges: boolean;
  isConflicting: boolean;
}) {
  if (input.hasHumanCommits) return 'skip-human-commits';
  const { hasOpenPr, existingPrPins, currentMainPins, candidateStatus, candidateTargetPins } =
    input;
  const eligible =
    candidateStatus === 'update-available' &&
    comparePins(currentMainPins, candidateTargetPins) === 'upgrade';
  if (hasOpenPr && existingPrPins) {
    if (pinsSatisfiedBy(existingPrPins, currentMainPins))
      return eligible ? 'refresh' : 'close-obsolete-pr';
    if (!pinsSatisfiedBy(existingPrPins, candidateTargetPins)) return 'noop';
  }
  if (candidateStatus === 'cooldown') return 'cooldown-skip';
  if (!eligible) return 'noop';
  if (!hasOpenPr) return 'create';
  return input.hasFileChanges || input.isConflicting ? 'refresh' : 'noop';
}

export function formatPrTitle(tool: Tool, target: ToolPins | string, currentPins?: ToolPins) {
  const pins = targetPinsFor(tool, target);
  const prefix = 'chore(tooling): upgrade';
  if (tool === 'e2e') {
    if (!currentPins) throw new Error('Missing current E2E pins');
    const changed = PACKAGES_BY_TOOL.e2e.filter((name) => pins[name] !== currentPins[name]);
    const suite = `${prefix} e2e suite`;
    const versions = changed.map((name) => `${name.replace('@e2e-dev/', '')} ${pins[name]}`);
    const title =
      changed.length === 1
        ? `${prefix} ${changed[0]} to ${pins[changed[0]!]}`
        : `${suite} (${versions.join(', ')})`;
    return title.length <= 72 ? title : suite;
  }
  const title = `${prefix} ${tool} to ${pins[tool]}`;
  if (title.length > 72) throw new Error('PR title exceeds 72 characters');
  return title;
}

export const RELEASE_REPO = {
  pnpm: 'pnpm/pnpm',
  'vite-plus': 'voidzero-dev/vite-plus',
  node: 'nodejs/node',
  cf: 'cloudflare/cf',
  e2e: 'e2e-inc/e2e',
} satisfies Record<AllTool, string>;

function tagPrefix(name: PackageName) {
  return name === 'pnpm' || name === 'vite-plus' || name === 'node' ? 'v' : `${name}@`;
}

export function parseReleaseTag(tagName: string, name: PackageName) {
  const prefix = tagPrefix(name);
  const version = tagName.slice(prefix.length);
  return tagName.startsWith(prefix) && isStableExactSemver(version) ? version : null;
}

type Release = { tag_name: string; body?: string | null };
export function renderPrBody(
  input: {
    tool: AllTool;
    releases: Release[];
    toolchainBefore?: ToolPins;
    toolchainAfter?: ToolPins;
    playwrightBefore?: string;
    playwrightAfter?: string;
  } & (
    | { currentPins: ToolPins; targetPins: ToolPins }
    | { currentVersion: string; targetVersion: string }
  ),
) {
  const { tool, releases, toolchainBefore = {}, toolchainAfter = {} } = input;
  const currentPins = 'currentPins' in input ? input.currentPins : { [tool]: input.currentVersion };
  const targetPins = 'targetPins' in input ? input.targetPins : { [tool]: input.targetVersion };
  const changed = PACKAGES_BY_TOOL[tool].filter((name) => currentPins[name] !== targetPins[name]);
  const lines = [
    '## What changed',
    '',
    '| Tool | Before | After |',
    '| --- | --- | --- |',
    ...changed.map((name) => `| ${name} | ${currentPins[name]} | ${targetPins[name]} |`),
  ];
  if (tool === 'vite-plus') {
    for (const [name, before] of Object.entries(toolchainBefore)) {
      const after = toolchainAfter[name];
      if (name !== tool && isStableExactSemver(after) && before !== after)
        lines.push(`| ${name} | ${before} | ${after} |`);
    }
  }
  const { playwrightBefore, playwrightAfter } = input;
  const browserChanged =
    tool === 'e2e' && playwrightBefore && playwrightAfter && playwrightBefore !== playwrightAfter;
  if (browserChanged)
    lines.push(`| playwright-core | ${exact(playwrightBefore)} | ${exact(playwrightAfter)} |`);
  const url = `https://github.com/${RELEASE_REPO[tool]}/releases`;
  for (const name of changed) {
    const current = exact(currentPins[name]);
    const target = exact(targetPins[name]);
    const label = tool === 'e2e' ? `${name} releases` : 'Releases';
    lines.push('', `[${label}](${url}) · \`${current}..${target}\``, '');
    const highlights = new Map<string, string>();
    for (const release of releases) {
      const version = parseReleaseTag(release.tag_name, name);
      if (!version || compareSemver(version, current) <= 0 || compareSemver(version, target) > 0)
        continue;
      const first = release.body
        ?.split(/\r?\n/)
        .find((line) => line.trim() && !line.startsWith('#'));
      const highlight = first
        ?.replace(/^[-*]\s+/, '')
        .replaceAll('@', '@\u200b')
        .slice(0, 240);
      highlights.set(
        version,
        `- [${release.tag_name}](${url}/tag/${release.tag_name})${highlight ? ' ' + highlight : ''}`,
      );
    }
    const tag = tagPrefix(name) + target;
    if (!highlights.has(target)) lines.push(`- [${tag}](${url}/tag/${tag})`);
    lines.push(...Array.from(highlights.values()).slice(0, 10));
  }
  lines.push(
    '',
    '## Verification',
    '',
    'Sync locally with `git pull --ff-only && vp install --frozen-lockfile`.',
  );
  if (browserChanged)
    lines.push(
      '',
      'Run `vp exec e2e-web install` locally. If rendering changes, review visual snapshots manually. Use `update-snapshots.yml` for Linux and run the snapshot tests locally for macOS.',
    );
  if (changed.includes('@e2e-dev/decision'))
    lines.push(
      '',
      'Deterministic CI E2E suites do not make live AI model calls. The `e2e-ai.yml` workflow covers those checks.',
    );
  return lines.join('\n');
}

export function renderFailureIssueBody(input: {
  tool: AllTool;
  targetVersion?: string;
  targetPins?: ToolPins | null;
  stage: string;
  firstFailedAt: string;
  lastFailedAt: string;
  runUrl: string;
  artifactName?: string;
  summary: string;
}) {
  const pins =
    input.targetPins ?? (input.targetVersion ? { [input.tool]: input.targetVersion } : {});
  const names = Object.keys(pins).sort();
  const targets = names.map((name) => `\`${name}@${exact(pins[name])}\``).join(', ');
  return [
    `The ${input.stage} job failed for ${targets || `\`${input.tool}\``}.`,
    `<!-- toolchain-target-pins:${JSON.stringify(pins, names)} -->`,
    '',
    input.summary.replaceAll('@', '@\u200b'),
    '',
    `- First failure: ${input.firstFailedAt}`,
    `- Latest failure: ${input.lastFailedAt}`,
    `- [Workflow run](${input.runUrl})`,
    input.artifactName ? `- Artifact: \`${input.artifactName}\`` : '- Artifact: N/A',
  ].join('\n');
}

export function parseFailureIssueTarget(
  body: string | null | undefined,
  tool?: AllTool,
): ToolPins | null {
  if (!body) return null;
  const marker = body.match(/<!-- toolchain-target-pins:(.*?) -->/);
  if (!marker) {
    const legacy = body.match(/([\w-]+)?@(\d+\.\d+\.\d+)/);
    const name = tool ?? legacy?.[1];
    return name && isStableExactSemver(legacy?.[2]) ? { [name]: legacy[2] } : null;
  }
  try {
    const pins = JSON.parse(marker[1]!);
    if (
      !pins ||
      typeof pins !== 'object' ||
      Array.isArray(pins) ||
      !Object.keys(pins).length ||
      !Object.values(pins).every(isStableExactSemver)
    )
      return null;
    if (tool) {
      const members = PACKAGES_BY_TOOL[tool];
      if (
        Object.keys(pins).length !== members.length ||
        !members.every((name) => Object.hasOwn(pins, name))
      )
        return null;
    }
    return pins;
  } catch {
    return null;
  }
}

export function isFailureIssueResolvedByPins(failedTarget: ToolPins | null, currentPins: ToolPins) {
  return (
    failedTarget === null ||
    Object.entries(failedTarget).every(
      ([name, version]) =>
        Object.hasOwn(currentPins, name) && compareSemver(currentPins[name]!, version) >= 0,
    )
  );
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

export function readPins(tool: Tool, ref?: string): ToolPins {
  function file(path: string) {
    return ref ? git('show', `${ref}:${path}`) : read(path);
  }
  if (tool === 'vite-plus')
    return { 'vite-plus': exact(workspace(file('pnpm-workspace.yaml')).catalog['vite-plus']) };
  const pkg = JSON.parse(file('package.json')) as Manifest;
  if (tool === 'pnpm') return { pnpm: exact(/^pnpm@(.+)$/.exec(pkg.packageManager)?.[1]) };
  if (tool === 'node') return { node: exact(pkg.devEngines.runtime.version) };
  return Object.fromEntries(
    PACKAGES_BY_TOOL[tool].map((name) => [name, exact(pkg.devDependencies[name])]),
  );
}

async function registry(name: string) {
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`npm returned ${response.status} for ${name}`);
  return (await response.json()) as RegistryDoc;
}

async function nodeReleaseTimestamp(version: string) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  try {
    const response = await fetch(
      `https://api.github.com/repos/nodejs/node/releases/tags/v${version}`,
      {
        signal: AbortSignal.timeout(30_000),
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'sionrbot-blog-toolchain-updater',
          ...(token && { Authorization: `Bearer ${token}` }),
        },
      },
    );
    if (response.ok) return ((await response.json()) as { published_at?: string }).published_at;
  } catch {
    // The release index still provides a conservative end-of-day timestamp.
  }
}

export async function resolveRelease(tool: Tool, ignoreCooldown = false) {
  const currentPins = readPins(tool);
  if (tool === 'node') {
    const response = await fetch('https://nodejs.org/dist/index.json', {
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Node.js index returned ${response.status}`);
    const indexEntries = (await response.json()) as NodeEntry[];
    const releasePublishedAt = await nodeReleaseTimestamp(latestLts(indexEntries).version);
    return evaluateNodeRelease({
      currentVersion: currentPins.node!,
      indexEntries,
      releasePublishedAt,
      nowMs: Date.now(),
      ignoreCooldown,
    });
  }
  const names: string[] = [...PACKAGES_BY_TOOL[tool]];
  if (tool === 'vite-plus') names.push(core, 'vitest', 'tsrs');
  const registryDocs = Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await registry(name)] as const)),
  );
  const release = evaluateMultiPackageRelease({
    currentPins,
    registryDocs,
    coupledPackages: registryDocs,
    nowMs: Date.now(),
    ignoreCooldown,
  });
  return {
    ...release,
    tool,
    currentVersion: currentPins[tool]!,
    targetVersion: release.targetPins[tool]!,
  };
}

export async function readLockedPlaywrightVersion() {
  const { resolveLockedPlaywrightVersion } = await import('./verify-ci-browsers.ts');
  return resolveLockedPlaywrightVersion(read('pnpm-lock.yaml'));
}

async function apply(tool: Tool, pins: ToolPins) {
  const target = pins[tool]!;
  function run(...args: string[]) {
    execFileSync('vp', args, { stdio: 'inherit' });
  }
  const before = read('package.json');
  if (tool === 'pnpm') {
    run('env', 'pin', `pnpm@${target}`, '--target', 'package-manager', '--force');
    const version = execFileSync('pnpm', ['--version'], { encoding: 'utf8' }).trim();
    if (version !== target) throw new Error(`Expected pnpm ${target}, got ${version}`);
  } else if (tool === 'vite-plus') {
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
  } else if (tool === 'node') {
    run('env', 'pin', target, '--target', 'dev-engines', '--force');
  } else {
    const pkg = JSON.parse(before) as Manifest;
    Object.assign(pkg.devDependencies, pins);
    writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
  }
  if (tool === 'node') {
    execFileSync('vp', ['install', '--frozen-lockfile'], {
      stdio: 'inherit',
      env: { ...process.env, PNPM_CONFIG_ENGINE_STRICT: 'true' },
    });
  } else {
    if (tool !== 'vite-plus' || read('package.json') !== before)
      run('install', '--no-frozen-lockfile');
    run('install', '--frozen-lockfile');
  }
  execFileSync('node', ['scripts/verify-release-pins.ts'], { stdio: 'inherit' });
  if (tool === 'e2e') {
    const { installedPlaywright } = await import('./verify-ci-browsers.ts');
    const locked = await readLockedPlaywrightVersion();
    const { version } = installedPlaywright();
    if (version !== locked) throw new Error(`Expected Playwright ${locked}, got ${version}`);
    if (!read('.agents/skills/e2e/SKILL.md').trim()) throw new Error('Empty E2E skill');
  }
}

function validateDiff(
  tool: Tool,
  target: ToolPins,
  base: string,
  catalog?: Catalog,
  tsrs?: string,
) {
  if (!/^[a-f0-9]{40}$/.test(base)) throw new Error('Expected a full base SHA');
  if (comparePins(readPins(tool, base), target) !== 'upgrade')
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

function isTool(value: string): value is Tool {
  return Object.hasOwn(BRANCH_BY_TOOL, value);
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
      'target-pins': string,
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
    for (const name of Object.keys(BRANCH_BY_TOOL) as Tool[]) await check(name);
    return;
  }
  if (!isTool(tool)) throw new Error(`Unknown tool: ${tool}`);
  async function check(name: Tool) {
    const result = await resolveRelease(name, values['ignore-cooldown']);
    const summary = PACKAGES_BY_TOOL[name]
      .map((pkg) => `${pkg} ${result.currentPins[pkg]} (latest ${result.targetPins[pkg]})`)
      .join(', ');
    console.log(`${summary}  ${result.status}`);
  }
  function targets(name: Tool) {
    const json = values['target-pins'];
    if (json === undefined) return targetPinsFor(name, exact(values.target));
    const pins = JSON.parse(json);
    if (values.target !== undefined || !pins || typeof pins !== 'object' || Array.isArray(pins))
      throw new Error('Expected only --target-pins with a JSON object');
    return targetPinsFor(name, pins);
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
      return apply(tool, targets(tool));
    case 'validate-diff': {
      const target = targets(tool);
      const catalog =
        tool === 'vite-plus'
          ? {
              'vite-plus': target['vite-plus']!,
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
