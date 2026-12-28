import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export type CiScope = 'full' | 'docs-only';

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
const docsFiles = new Set(['README.md', 'AGENTS.md', 'LICENSE', 'THIRD-PARTY-NOTICES.md']);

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

    const before: string[] = [];
    const after: string[] = [];
    for (const { status, path } of entries) {
      if (
        !['A', 'M', 'D'].includes(status) ||
        !(docsFiles.has(path) || /^docs\/(?:[^/]+\/)*[^/]+\.md$/.test(path))
      )
        return { scope: 'full', reason: 'changes outside the documentation allowlist' };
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
