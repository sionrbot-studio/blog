import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  classifyCiScope,
  isReleaseMetaPackageDiff,
  releaseVersionBranch,
  type PullRequestScopeEvent,
} from '../../scripts/ci-fast-path.ts';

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

  put(
    'package.json',
    JSON.stringify(
      { name: 'sionrbot-blog', version: '1.13.0', scripts: { build: 'astro build' } },
      null,
      2,
    ) + '\n',
  );
  put('.release-please-manifest.json', '{\n  ".": "1.13.0"\n}\n');
  put('CHANGELOG.md', '# Changelog\n\n## 1.13.0\n\n- baseline\n');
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

describe('isReleaseMetaPackageDiff', () => {
  test('accepts package.json diffs that only change version to a stable semver', () => {
    const base = JSON.stringify({ name: 'blog', version: '1.13.0', scripts: { a: '1' } });
    const head = JSON.stringify({ name: 'blog', version: '1.13.1', scripts: { a: '1' } });
    expect(isReleaseMetaPackageDiff(base, head)).toEqual({ ok: true, version: '1.13.1' });
  });

  test('rejects package.json changes to scripts, dependencies, or invalid versions', () => {
    const base = JSON.stringify({ name: 'blog', version: '1.13.0', scripts: { a: '1' } });
    const changedScripts = JSON.stringify({ name: 'blog', version: '1.13.1', scripts: { a: '2' } });
    expect(isReleaseMetaPackageDiff(base, changedScripts).ok).toBe(false);

    const prerelease = JSON.stringify({
      name: 'blog',
      version: '1.13.1-rc.1',
      scripts: { a: '1' },
    });
    expect(isReleaseMetaPackageDiff(base, prerelease).ok).toBe(false);
  });
});

describe('classifyCiScope', () => {
  test('uses release-meta fast-path for main release-please version PRs that only change release metadata', () => {
    const repo = makeRepo();
    repo.git('checkout', '-b', releaseVersionBranch);
    repo.put(
      'package.json',
      JSON.stringify(
        { name: 'sionrbot-blog', version: '1.14.0', scripts: { build: 'astro build' } },
        null,
        2,
      ) + '\n',
    );
    repo.put('.release-please-manifest.json', '{\n  ".": "1.14.0"\n}\n');
    repo.put('CHANGELOG.md', '# Changelog\n\n## 1.14.0\n\n- feat: new feature\n');
    const headSha = repo.commit('chore(release): release 1.14.0');
    makePrMergeCommit(repo, repo.base, headSha);

    const decision = classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('main', repo.base, releaseVersionBranch, headSha),
    });
    expect(decision.scope).toBe('release-meta');
    expect(decision.reason).toContain('v1.14.0');
  });

  test('falls back to full CI if version PR modifies code, adds scripts, mismatches versions, or uses symlinks', () => {
    const cases: { name: string; mutate: (repo: ReturnType<typeof makeRepo>) => void }[] = [
      {
        name: 'touches src/',
        mutate: (repo) => {
          repo.put('src/index.ts', 'export const ok = false;\n');
          repo.put('CHANGELOG.md', '# Changelog\n\n## 1.14.0\n');
        },
      },
      {
        name: 'mutates package.json scripts',
        mutate: (repo) => {
          repo.put(
            'package.json',
            JSON.stringify(
              { name: 'sionrbot-blog', version: '1.14.0', scripts: { build: 'evil' } },
              null,
              2,
            ) + '\n',
          );
          repo.put('.release-please-manifest.json', '{\n  ".": "1.14.0"\n}\n');
        },
      },
      {
        name: 'mismatches manifest and package versions',
        mutate: (repo) => {
          repo.put('.release-please-manifest.json', '{\n  ".": "1.14.0"\n}\n');
        },
      },
      {
        name: 'replaces CHANGELOG.md with a symlink',
        mutate: (repo) => {
          unlinkSync(join(repo.cwd, 'CHANGELOG.md'));
          symlinkSync('package.json', join(repo.cwd, 'CHANGELOG.md'));
        },
      },
    ];

    for (const item of cases) {
      const repo = makeRepo();
      repo.git('checkout', '-b', releaseVersionBranch);
      item.mutate(repo);
      const headSha = repo.commit(`chore: ${item.name}`);
      makePrMergeCommit(repo, repo.base, headSha);

      const decision = classifyCiScope({
        cwd: repo.cwd,
        repository: REPO,
        eventName: 'pull_request',
        event: prEvent('main', repo.base, releaseVersionBranch, headSha),
      });
      expect(decision.scope, item.name).toBe('full');
    }
  });

  test('always requires full CI for non-pull_request events, fork PRs, or regular feature PRs', () => {
    const repo = makeRepo();
    repo.git('checkout', '-b', 'feat/demo');
    repo.put('CHANGELOG.md', '# Changelog\n\n- note\n');
    const headSha = repo.commit('feat: demo');
    makePrMergeCommit(repo, repo.base, headSha);

    expect(
      classifyCiScope({
        cwd: repo.cwd,
        repository: REPO,
        eventName: 'merge_group',
        event: prEvent('main', repo.base, releaseVersionBranch, headSha),
      }).scope,
    ).toBe('full');

    expect(
      classifyCiScope({
        cwd: repo.cwd,
        repository: REPO,
        eventName: 'pull_request',
        event: prEvent('main', repo.base, 'feat/demo', headSha),
      }).scope,
    ).toBe('full');

    expect(
      classifyCiScope({
        cwd: repo.cwd,
        repository: REPO,
        eventName: 'pull_request',
        event: prEvent('main', repo.base, releaseVersionBranch, headSha, 'fork/blog'),
      }).scope,
    ).toBe('full');
  });
});
