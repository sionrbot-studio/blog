import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

export const releaseVersionBranch = 'release-please--branches--main--components--sionrbot-blog';

export type CiScope = 'full' | 'release-meta' | 'docs-only';

export interface CiScopeDecision {
  readonly scope: CiScope;
  readonly reason: string;
}

export interface PullRequestScopeEvent {
  pull_request?: {
    number?: number;
    base?: { ref?: string; sha?: string; repo?: { full_name?: string } };
    head?: { ref?: string; sha?: string; repo?: { full_name?: string } };
  };
}

const fullSha = /^[a-f0-9]{40}$/;
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const docsFiles = new Set([
  'README.md',
  'AGENTS.md',
  'CHANGELOG.md',
  'LICENSE',
  'THIRD-PARTY-NOTICES.md',
]);
const releaseMetaFiles = new Set(['package.json', '.release-please-manifest.json', 'CHANGELOG.md']);

type GitRunner = (cwd: string, ...args: string[]) => string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', `safe.directory=${realpathSync(cwd)}`, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

export function isReleaseMetaPackageDiff(
  baseRaw: string,
  headRaw: string,
): { ok: true; version: string } | { ok: false; reason: string } {
  let basePkg: unknown;
  let headPkg: unknown;
  try {
    basePkg = JSON.parse(baseRaw);
    headPkg = JSON.parse(headRaw);
  } catch {
    return { ok: false, reason: 'package.json is not valid JSON' };
  }
  if (
    !basePkg ||
    typeof basePkg !== 'object' ||
    Array.isArray(basePkg) ||
    !headPkg ||
    typeof headPkg !== 'object' ||
    Array.isArray(headPkg)
  ) {
    return { ok: false, reason: 'package.json root must be a JSON object' };
  }
  const baseObj = basePkg as Record<string, unknown>;
  const headObj = headPkg as Record<string, unknown>;
  if (typeof headObj.version !== 'string' || !stableVersion.test(headObj.version)) {
    return { ok: false, reason: 'HEAD package.json version is not a valid stable semver' };
  }
  if (!isDeepStrictEqual({ ...baseObj, version: '' }, { ...headObj, version: '' })) {
    return { ok: false, reason: 'package.json changed fields other than version' };
  }
  return { ok: true, version: headObj.version };
}

type Change = { status: string; path: string };

function parseNullDelimitedNameStatus(raw: string): Change[] | null {
  if (!raw.endsWith('\0')) return null;
  const tokens = raw.slice(0, -1).split('\0');
  if (tokens.length % 2 !== 0) return null;
  const entries: Change[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    entries.push({ status: tokens[i]!, path: tokens[i + 1]! });
  }
  return entries;
}

function regularDocs(cwd: string, tree: string, paths: string[], runGit: GitRunner): boolean {
  if (!paths.length) return true;
  const raw = runGit(cwd, '--literal-pathspecs', 'ls-tree', '-z', tree, '--', ...paths);
  const expected = new Set(paths);
  for (const line of raw.split('\0')) {
    if (!line) continue;
    if (!line.startsWith('100644 blob ') || !expected.delete(line.slice(line.indexOf('\t') + 1)))
      return false;
  }
  return expected.size === 0;
}

function verifyReleaseMetaChanges(
  cwd: string,
  baseSha: string,
  runGit: GitRunner,
  entries: Change[],
): { ok: true; reason: string } | { ok: false; reason: string } {
  for (const entry of entries) {
    if (entry.status !== 'M') {
      return {
        ok: false,
        reason: `disallowed git status "${entry.status}" on ${entry.path}`,
      };
    }
    if (!releaseMetaFiles.has(entry.path)) {
      return { ok: false, reason: `file outside release metadata allowlist: ${entry.path}` };
    }
  }

  // Ensure every modified metadata entry is a regular file (100644), never a symlink or submodule.
  const treeLines = runGit(cwd, 'ls-tree', 'HEAD', '--', ...entries.map((entry) => entry.path))
    .trim()
    .split('\n')
    .filter(Boolean);
  if (treeLines.length !== entries.length) {
    return { ok: false, reason: 'unexpected git ls-tree count for release metadata files' };
  }
  for (const line of treeLines) {
    if (!line.startsWith('100644 blob ')) {
      return { ok: false, reason: `non-regular file mode in release metadata: ${line}` };
    }
  }

  let headPkgRaw: string;
  let headManifestRaw: string;
  try {
    headPkgRaw = runGit(cwd, 'show', 'HEAD:package.json');
    headManifestRaw = runGit(cwd, 'show', 'HEAD:.release-please-manifest.json');
  } catch {
    return { ok: false, reason: 'unable to read HEAD version metadata files' };
  }

  let manifestObj: unknown;
  try {
    manifestObj = JSON.parse(headManifestRaw);
  } catch {
    return { ok: false, reason: '.release-please-manifest.json is not valid JSON' };
  }
  if (
    !manifestObj ||
    typeof manifestObj !== 'object' ||
    Array.isArray(manifestObj) ||
    Object.keys(manifestObj).length !== 1 ||
    typeof (manifestObj as Record<string, unknown>)['.'] !== 'string' ||
    !stableVersion.test((manifestObj as Record<string, unknown>)['.'] as string)
  ) {
    return {
      ok: false,
      reason: '.release-please-manifest.json must contain only a single stable "." version',
    };
  }
  const manifestVersion = (manifestObj as Record<string, string>)['.']!;

  let headPkgObj: unknown;
  try {
    headPkgObj = JSON.parse(headPkgRaw);
  } catch {
    return { ok: false, reason: 'HEAD package.json is not valid JSON' };
  }
  const headPkgVersion =
    headPkgObj && typeof headPkgObj === 'object' && !Array.isArray(headPkgObj)
      ? (headPkgObj as Record<string, unknown>).version
      : undefined;
  if (headPkgVersion !== manifestVersion) {
    return {
      ok: false,
      reason: 'package.json and .release-please-manifest.json versions do not match',
    };
  }

  if (entries.some((entry) => entry.path === 'package.json')) {
    let basePkgRaw: string;
    try {
      basePkgRaw = runGit(cwd, 'show', `${baseSha}:package.json`);
    } catch {
      return { ok: false, reason: 'unable to read base package.json' };
    }
    const pkgCheck = isReleaseMetaPackageDiff(basePkgRaw, headPkgRaw);
    if (!pkgCheck.ok) return pkgCheck;
  }

  return {
    ok: true,
    reason: `release metadata only (${entries.map((entry) => entry.path).join(', ')}; v${manifestVersion})`,
  };
}

export function classifyCiScope(options: {
  readonly cwd: string;
  readonly repository: string;
  readonly eventName: string | undefined;
  readonly event: PullRequestScopeEvent | null;
  readonly runGit?: GitRunner;
}): CiScopeDecision {
  const { cwd, repository, eventName, event, runGit = git } = options;

  if (eventName !== 'pull_request') {
    return { scope: 'full', reason: `event "${eventName ?? 'unknown'}" requires full CI` };
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    return { scope: 'full', reason: 'invalid repository identifier' };
  }

  const pr = event?.pull_request;
  const baseRef = pr?.base?.ref;
  const headRef = pr?.head?.ref;
  const baseSha = pr?.base?.sha;
  const headSha = pr?.head?.sha;
  if (
    !baseRef ||
    !headRef ||
    !baseSha ||
    !headSha ||
    !fullSha.test(baseSha) ||
    !fullSha.test(headSha) ||
    pr?.base?.repo?.full_name !== repository ||
    pr?.head?.repo?.full_name !== repository
  ) {
    return { scope: 'full', reason: 'not a same-repository pull request with complete SHAs' };
  }

  let parents: string[];
  try {
    parents = runGit(cwd, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ');
  } catch {
    return { scope: 'full', reason: 'unable to inspect HEAD parents' };
  }
  if (parents.length !== 3 || parents[1] !== baseSha || parents[2] !== headSha) {
    return { scope: 'full', reason: 'checkout HEAD does not match pull request merge commit' };
  }

  try {
    const raw = runGit(cwd, 'diff', '--name-status', '--no-renames', '-z', baseSha, 'HEAD');
    const entries = parseNullDelimitedNameStatus(raw);
    if (!entries) return { scope: 'full', reason: 'empty or invalid diff' };

    let reason = 'changes outside the documentation allowlist';
    if (baseRef === 'main' && headRef === releaseVersionBranch) {
      const check = verifyReleaseMetaChanges(cwd, baseSha, runGit, entries);
      if (check.ok) return { scope: 'release-meta', reason: check.reason };
      reason = `fallback to full: ${check.reason}`;
    }

    const before: string[] = [];
    const after: string[] = [];
    for (const { status, path } of entries) {
      if (
        !['A', 'M', 'D'].includes(status) ||
        !(docsFiles.has(path) || /^docs\/(?:[^/]+\/)*[^/]+\.md$/.test(path))
      )
        return { scope: 'full', reason };
      if (status !== 'A') before.push(path);
      if (status !== 'D') after.push(path);
    }
    if (!regularDocs(cwd, baseSha, before, runGit) || !regularDocs(cwd, 'HEAD', after, runGit))
      return { scope: 'full', reason: 'unexpected documentation file mode or path' };
    return { scope: 'docs-only', reason: 'only regular documentation files changed' };
  } catch {
    return { scope: 'full', reason: 'unable to inspect changed files' };
  }
}

async function main(): Promise<void> {
  const {
    GITHUB_REPOSITORY: repository = '',
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_EVENT_NAME: eventName,
    GITHUB_OUTPUT: outputPath,
  } = process.env;

  let event: PullRequestScopeEvent | null = null;
  if (eventPath) {
    try {
      event = JSON.parse(await readFile(eventPath, 'utf8')) as PullRequestScopeEvent;
    } catch {
      event = null;
    }
  }

  const decision = classifyCiScope({
    cwd: process.cwd(),
    repository,
    eventName,
    event,
  });

  const safeReason = decision.reason.replace(/[\r\n]+/g, ' ');
  console.log(`CI scope: ${decision.scope} (${safeReason})`);
  if (outputPath) {
    await appendFile(outputPath, `scope=${decision.scope}\nreason=${safeReason}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
