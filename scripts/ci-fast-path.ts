import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  classifyReleaseHeadBranch,
  isBackMergeHeadBranch,
  releaseVersionBranch,
  type GatePullRequestEvent,
} from './release-gate.ts';

export type CiScope = 'full' | 'release-meta' | 'verified-promote';

export interface CiScopeDecision {
  readonly scope: CiScope;
  readonly reason: string;
}

export interface CiFastPathApi {
  hasVerifiedMainMergeGroupCi(headSha: string): Promise<boolean>;
}

const fullSha = /^[a-f0-9]{40}$/;
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const releaseMetaFiles = new Set(['package.json', '.release-please-manifest.json', 'CHANGELOG.md']);

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', `safe.directory=${realpathSync(cwd)}`, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function isAncestor(cwd: string, ancestor: string, descendant: string): boolean {
  try {
    git(cwd, 'merge-base', '--is-ancestor', ancestor, descendant);
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 1) return false;
    throw error;
  }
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

function parseNullDelimitedNameStatus(raw: string): { status: string; path: string }[] | null {
  const tokens = raw.split('\0');
  if (tokens.length > 0 && tokens[tokens.length - 1] === '') tokens.pop();
  if (tokens.length === 0 || tokens.length % 2 !== 0) return null;
  const entries: { status: string; path: string }[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    entries.push({ status: tokens[i]!, path: tokens[i + 1]! });
  }
  return entries;
}

function verifyReleaseMetaChanges(
  cwd: string,
  baseSha: string,
): { ok: true; reason: string } | { ok: false; reason: string } {
  const raw = git(cwd, 'diff', '--name-status', '--no-renames', '-z', baseSha, 'HEAD');
  const entries = parseNullDelimitedNameStatus(raw);
  if (!entries || entries.length === 0) {
    return { ok: false, reason: 'no changed files detected for release-meta check' };
  }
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
  const treeLines = git(cwd, 'ls-tree', 'HEAD', '--', ...entries.map((entry) => entry.path))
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
    headPkgRaw = git(cwd, 'show', 'HEAD:package.json');
    headManifestRaw = git(cwd, 'show', 'HEAD:.release-please-manifest.json');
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
    const basePkgRaw = git(cwd, 'show', `${baseSha}:package.json`);
    const pkgCheck = isReleaseMetaPackageDiff(basePkgRaw, headPkgRaw);
    if (!pkgCheck.ok) return pkgCheck;
    if (pkgCheck.version !== manifestVersion) {
      return { ok: false, reason: 'package.json version does not match manifest version' };
    }
  }

  return {
    ok: true,
    reason: `release metadata only (${entries.map((entry) => entry.path).join(', ')}; v${manifestVersion})`,
  };
}

export async function classifyCiScope(options: {
  readonly cwd: string;
  readonly repository: string;
  readonly eventName: string | undefined;
  readonly event: GatePullRequestEvent | null;
  readonly api: CiFastPathApi;
  readonly mainRef?: string;
}): Promise<CiScopeDecision> {
  const { cwd, repository, eventName, event, api, mainRef = 'refs/remotes/origin/main' } = options;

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
    parents = git(cwd, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ');
  } catch {
    return { scope: 'full', reason: 'unable to inspect HEAD parents' };
  }
  if (parents.length !== 3 || parents[1] !== baseSha || parents[2] !== headSha) {
    return { scope: 'full', reason: 'checkout HEAD does not match pull request merge commit' };
  }

  const isReleaseVersionPr = baseRef === 'release' && headRef === releaseVersionBranch;
  const isBackMergePr = baseRef === 'main' && isBackMergeHeadBranch(headRef);
  if (isReleaseVersionPr || isBackMergePr) {
    const check = verifyReleaseMetaChanges(cwd, baseSha);
    return check.ok
      ? { scope: 'release-meta', reason: check.reason }
      : { scope: 'full', reason: `fallback to full: ${check.reason}` };
  }

  const isPromotePr = baseRef === 'release' && classifyReleaseHeadBranch(headRef) === 'promote';
  if (isPromotePr) {
    let mergeTree: string;
    let headTree: string;
    try {
      mergeTree = git(cwd, 'rev-parse', 'HEAD^{tree}').trim();
      headTree = git(cwd, 'rev-parse', `${headSha}^{tree}`).trim();
    } catch {
      return { scope: 'full', reason: 'fallback to full: unable to resolve commit trees' };
    }
    if (!fullSha.test(mergeTree) || mergeTree !== headTree) {
      return {
        scope: 'full',
        reason: 'fallback to full: promote merge tree differs from headSha tree',
      };
    }

    let onMain = false;
    try {
      onMain = isAncestor(cwd, headSha, mainRef);
    } catch {
      return { scope: 'full', reason: 'fallback to full: unable to verify main ancestry' };
    }
    if (!onMain) {
      return {
        scope: 'full',
        reason: `fallback to full: promote head ${headSha.slice(0, 7)} is not an ancestor of ${mainRef}`,
      };
    }

    try {
      const verified = await api.hasVerifiedMainMergeGroupCi(headSha);
      if (verified) {
        return {
          scope: 'verified-promote',
          reason: `promote tree matches main commit ${headSha.slice(0, 7)} verified by merge_group CI`,
        };
      }
      return {
        scope: 'full',
        reason: `fallback to full: no successful merge_group CI run found for ${headSha.slice(0, 7)}`,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return {
        scope: 'full',
        reason: `fallback to full: unable to query merge_group CI status (${msg})`,
      };
    }
  }

  return { scope: 'full', reason: `standard pull request (${headRef} -> ${baseRef})` };
}

export function ciFastPathApi(repository: string, token: string, fetcher = fetch): CiFastPathApi {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid repository');

  return {
    async hasVerifiedMainMergeGroupCi(headSha: string): Promise<boolean> {
      if (!fullSha.test(headSha)) return false;
      const url = `https://api.github.com/repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${headSha}&event=merge_group&status=completed&per_page=20`;
      const response = await fetcher(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        throw new Error(`GitHub GET workflow runs: ${response.status}`);
      }
      const payload = (await response.json()) as {
        workflow_runs?: {
          head_sha?: string;
          head_branch?: string;
          event?: string;
          status?: string;
          conclusion?: string;
          path?: string;
          head_repository?: { full_name?: string };
        }[];
      };
      return (payload.workflow_runs ?? []).some(
        (run) =>
          run.head_sha === headSha &&
          typeof run.head_branch === 'string' &&
          run.head_branch.startsWith('gh-readonly-queue/main/') &&
          run.event === 'merge_group' &&
          run.status === 'completed' &&
          run.conclusion === 'success' &&
          run.path === '.github/workflows/ci.yml' &&
          run.head_repository?.full_name === repository,
      );
    },
  };
}

async function main(): Promise<void> {
  const {
    GITHUB_REPOSITORY: repository = '',
    GITHUB_TOKEN: token = '',
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_EVENT_NAME: eventName,
    GITHUB_OUTPUT: outputPath,
  } = process.env;

  let event: GatePullRequestEvent | null = null;
  if (eventPath) {
    try {
      event = JSON.parse(await readFile(eventPath, 'utf8')) as GatePullRequestEvent;
    } catch {
      event = null;
    }
  }

  const api: CiFastPathApi =
    repository && token
      ? ciFastPathApi(repository, token)
      : { hasVerifiedMainMergeGroupCi: async () => false };

  const decision = await classifyCiScope({
    cwd: process.cwd(),
    repository,
    eventName,
    event,
    api,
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
