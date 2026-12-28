import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { classifyCiScope, type PullRequestScopeEvent } from '../../../scripts/ci-fast-path.ts';

const REPO = 'sionrbot-studio/blog';
const dirs: string[] = [];

function makeRepo() {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-fast-path-'));
  dirs.push(cwd);
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    }).trim();

  git('init', '-b', 'main');
  const put = (path: string, content: string) => {
    const full = join(cwd, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  const commit = (message: string) => {
    git('add', '-A');
    git('commit', '-m', message);
    return git('rev-parse', 'HEAD');
  };

  put('package.json', '{}');
  put('AGENTS.md', 'initial');
  put('src/index.ts', 'export const ok = true;\n');
  const base = commit('chore: initial');
  return { cwd, git, put, commit, base };
}

function prEvent(
  baseRef: string,
  baseSha: string,
  headRef: string,
  headSha: string,
  headRepo = REPO,
): PullRequestScopeEvent {
  return {
    pull_request: {
      number: 250,
      base: { ref: baseRef, sha: baseSha, repo: { full_name: REPO } },
      head: { ref: headRef, sha: headSha, repo: { full_name: headRepo } },
    },
  };
}

function makePrMergeCommit(
  repo: ReturnType<typeof makeRepo>,
  baseSha: string,
  headSha: string,
): string {
  repo.git('checkout', '--detach', baseSha);
  repo.git('merge', '--no-ff', '--no-commit', headSha);
  repo.git('commit', '-m', 'Merge PR');
  return repo.git('rev-parse', 'HEAD');
}

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

describe('classifyCiScope git integration', () => {
  function docsScope(repo: ReturnType<typeof makeRepo>, base = repo.base) {
    const head = repo.commit('docs: update');
    makePrMergeCommit(repo, base, head);
    return classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('main', base, 'docs', head),
    }).scope;
  }

  test('accepts regular documentation additions, updates and deletions', () => {
    const repo = makeRepo();
    for (const file of [
      'README.md',
      'AGENTS.md',
      'LICENSE',
      'THIRD-PARTY-NOTICES.md',
      'docs/one.md',
      'docs/a/new\nline.md',
    ])
      repo.put(file, 'docs');
    expect(docsScope(repo)).toBe('docs-only');
    const base = repo.git('rev-parse', 'HEAD');
    repo.git('rm', 'README.md');
    expect(docsScope(repo, base)).toBe('docs-only');
  });

  test('checks both sides of renames and mixed diffs', () => {
    const repo = makeRepo();
    repo.git('mv', 'src/index.ts', 'README.md');
    repo.put('AGENTS.md', 'new');
    expect(docsScope(repo)).toBe('full');
  });

  test.each(['symlink', 'executable'])('rejects a %s in either tree', (mode) => {
    const repo = makeRepo();
    const path = join(repo.cwd, 'README.md');
    if (mode === 'symlink') symlinkSync('package.json', path);
    else {
      repo.put('README.md', 'docs');
      chmodSync(path, 0o755);
    }
    expect(docsScope(repo)).toBe('full');
    const base = repo.git('rev-parse', 'HEAD');
    if (mode === 'symlink') unlinkSync(path);
    else chmodSync(path, 0o644);
    expect(docsScope(repo, base)).toBe('full');
  });
});
