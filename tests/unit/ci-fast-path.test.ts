import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  ciFastPathApi,
  classifyCiScope,
  isReleaseMetaPackageDiff,
  type CiFastPathApi,
} from '../../scripts/ci-fast-path.ts';
import { releaseVersionBranch, type GatePullRequestEvent } from '../../scripts/release-gate.ts';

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
      { name: 'sionrbot-blog', version: '1.12.0', scripts: { build: 'astro build' } },
      null,
      2,
    ) + '\n',
  );
  put('.release-please-manifest.json', '{\n  ".": "1.12.0"\n}\n');
  put('CHANGELOG.md', '# Changelog\n\n## 1.12.0\n\n- baseline\n');
  put('src/index.ts', 'export const ok = true;\n');
  const base = commit('chore: initial');
  git('branch', 'release', base);
  git('update-ref', 'refs/remotes/origin/main', base);
  return { cwd, git, put, commit, base };
}

function prEvent(
  baseRef: string,
  baseSha: string,
  headRef: string,
  headSha: string,
  headRepo = REPO,
): GatePullRequestEvent {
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

const neverVerifiedApi: CiFastPathApi = {
  hasVerifiedMainMergeGroupCi: async () => false,
};

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

describe('isReleaseMetaPackageDiff', () => {
  test('accepts package.json diffs that only change version to a stable semver', () => {
    const base = JSON.stringify({ name: 'blog', version: '1.12.0', scripts: { a: '1' } });
    const head = JSON.stringify({ name: 'blog', version: '1.12.1', scripts: { a: '1' } });
    expect(isReleaseMetaPackageDiff(base, head)).toEqual({ ok: true, version: '1.12.1' });
  });

  test('rejects package.json changes to scripts, dependencies, or invalid versions', () => {
    const base = JSON.stringify({ name: 'blog', version: '1.12.0', scripts: { a: '1' } });
    const changedScripts = JSON.stringify({ name: 'blog', version: '1.12.1', scripts: { a: '2' } });
    expect(isReleaseMetaPackageDiff(base, changedScripts).ok).toBe(false);

    const prerelease = JSON.stringify({
      name: 'blog',
      version: '1.12.1-rc.1',
      scripts: { a: '1' },
    });
    expect(isReleaseMetaPackageDiff(base, prerelease).ok).toBe(false);
  });
});

describe('classifyCiScope', () => {
  test('always returns full for non-pull_request events and standard feature PRs', async () => {
    const repo = makeRepo();
    const res = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'merge_group',
      event: null,
      api: neverVerifiedApi,
    });
    expect(res.scope).toBe('full');

    repo.git('checkout', '-b', 'feat/demo', repo.base);
    repo.put('src/index.ts', 'export const ok = false;\n');
    const headSha = repo.commit('feat: demo');
    makePrMergeCommit(repo, repo.base, headSha);

    const featureRes = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('main', repo.base, 'feat/demo', headSha),
      api: neverVerifiedApi,
    });
    expect(featureRes.scope).toBe('full');
  });

  test('classifies release-please and back-merge version-metadata-only PRs as release-meta', async () => {
    const repo = makeRepo();
    repo.git('checkout', '-b', releaseVersionBranch, 'release');
    repo.put(
      'package.json',
      JSON.stringify(
        { name: 'sionrbot-blog', version: '1.12.1', scripts: { build: 'astro build' } },
        null,
        2,
      ) + '\n',
    );
    repo.put('.release-please-manifest.json', '{\n  ".": "1.12.1"\n}\n');
    repo.put('CHANGELOG.md', '# Changelog\n\n## 1.12.1\n\n- fix\n\n## 1.12.0\n\n- baseline\n');
    const headSha = repo.commit('chore(release): release 1.12.1');
    makePrMergeCommit(repo, repo.base, headSha);

    const versionPr = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('release', repo.base, releaseVersionBranch, headSha),
      api: neverVerifiedApi,
    });
    expect(versionPr.scope).toBe('release-meta');

    const backMergePr = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('main', repo.base, 'release', headSha),
      api: neverVerifiedApi,
    });
    expect(backMergePr.scope).toBe('release-meta');
  });

  test('falls back to full if release-please PR edits non-version fields, extra files, or symlinks', async () => {
    const repo = makeRepo();
    repo.git('checkout', '-b', releaseVersionBranch, 'release');
    repo.put(
      'package.json',
      JSON.stringify(
        { name: 'sionrbot-blog', version: '1.12.1', scripts: { build: 'evil' } },
        null,
        2,
      ) + '\n',
    );
    repo.put('.release-please-manifest.json', '{\n  ".": "1.12.1"\n}\n');
    const badPkgHead = repo.commit('chore(release): tamper scripts');
    makePrMergeCommit(repo, repo.base, badPkgHead);

    expect(
      (
        await classifyCiScope({
          cwd: repo.cwd,
          repository: REPO,
          eventName: 'pull_request',
          event: prEvent('release', repo.base, releaseVersionBranch, badPkgHead),
          api: neverVerifiedApi,
        })
      ).scope,
    ).toBe('full');

    const repo2 = makeRepo();
    repo2.git('checkout', '-b', releaseVersionBranch, 'release');
    repo2.put('CHANGELOG.md', '# updated\n');
    repo2.put('src/index.ts', 'export const ok = 42;\n');
    const extraFileHead = repo2.commit('chore(release): extra code file');
    makePrMergeCommit(repo2, repo2.base, extraFileHead);

    expect(
      (
        await classifyCiScope({
          cwd: repo2.cwd,
          repository: REPO,
          eventName: 'pull_request',
          event: prEvent('release', repo2.base, releaseVersionBranch, extraFileHead),
          api: neverVerifiedApi,
        })
      ).scope,
    ).toBe('full');

    const repo3 = makeRepo();
    repo3.git('checkout', '-b', releaseVersionBranch, 'release');
    unlinkSync(join(repo3.cwd, 'CHANGELOG.md'));
    symlinkSync('src/index.ts', join(repo3.cwd, 'CHANGELOG.md'));
    const symlinkHead = repo3.commit('chore(release): symlink changelog');
    makePrMergeCommit(repo3, repo3.base, symlinkHead);

    expect(
      (
        await classifyCiScope({
          cwd: repo3.cwd,
          repository: REPO,
          eventName: 'pull_request',
          event: prEvent('release', repo3.base, releaseVersionBranch, symlinkHead),
          api: neverVerifiedApi,
        })
      ).scope,
    ).toBe('full');
  });

  test('classifies promote/* PR as verified-promote only when tree matches, on main, and merge_group CI passed', async () => {
    const repo = makeRepo();
    repo.git('checkout', 'main');
    repo.put('src/index.ts', 'export const ok = "shipped";\n');
    const mainHead = repo.commit('feat: shipped feature');
    repo.git('update-ref', 'refs/remotes/origin/main', mainHead);
    repo.git('branch', 'promote/shipped', mainHead);
    makePrMergeCommit(repo, repo.base, mainHead);

    const verifiedApi: CiFastPathApi = {
      hasVerifiedMainMergeGroupCi: async (sha) => sha === mainHead,
    };
    const verified = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('release', repo.base, 'promote/shipped', mainHead),
      api: verifiedApi,
    });
    expect(verified.scope).toBe('verified-promote');

    // Missing merge_group verification -> full
    const unverified = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('release', repo.base, 'promote/shipped', mainHead),
      api: neverVerifiedApi,
    });
    expect(unverified.scope).toBe('full');

    // API error -> fail closed to full
    const errorApi: CiFastPathApi = {
      hasVerifiedMainMergeGroupCi: async () => {
        throw new Error('503');
      },
    };
    const errored = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('release', repo.base, 'promote/shipped', mainHead),
      api: errorApi,
    });
    expect(errored.scope).toBe('full');

    // Fork PR -> full
    const fork = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('release', repo.base, 'promote/shipped', mainHead, 'attacker/blog'),
      api: verifiedApi,
    });
    expect(fork.scope).toBe('full');
  });

  test('falls back to full when promote merge tree diverges from headSha tree or head is not on main', async () => {
    const repo = makeRepo();
    // Diverge release with a content commit so merge tree != headSha tree
    repo.git('checkout', 'release');
    repo.put('src/post.md', '# post\n');
    const releaseHead = repo.commit('content: new post');

    repo.git('checkout', 'main');
    repo.put('src/index.ts', 'export const ok = "main-change";\n');
    const mainHead = repo.commit('feat: main change');
    repo.git('update-ref', 'refs/remotes/origin/main', mainHead);
    repo.git('branch', 'promote/diverged', mainHead);
    makePrMergeCommit(repo, releaseHead, mainHead);

    const alwaysVerified: CiFastPathApi = { hasVerifiedMainMergeGroupCi: async () => true };
    const diverged = await classifyCiScope({
      cwd: repo.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('release', releaseHead, 'promote/diverged', mainHead),
      api: alwaysVerified,
    });
    expect(diverged.scope).toBe('full');
    expect(diverged.reason).toContain('tree differs');

    // Head commit not yet on origin/main
    const repo2 = makeRepo();
    repo2.git('checkout', '-b', 'promote/unmerged', repo2.base);
    repo2.put('src/index.ts', 'export const ok = "unmerged";\n');
    const unmergedHead = repo2.commit('feat: not on main');
    makePrMergeCommit(repo2, repo2.base, unmergedHead);

    const notOnMain = await classifyCiScope({
      cwd: repo2.cwd,
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('release', repo2.base, 'promote/unmerged', unmergedHead),
      api: alwaysVerified,
    });
    expect(notOnMain.scope).toBe('full');
    expect(notOnMain.reason).toContain('not an ancestor');
  });
});

describe('ciFastPathApi', () => {
  test('accepts only completed successful ci.yml merge_group runs on main queue for the exact SHA', async () => {
    const sha = 'a'.repeat(40);
    const makeResponse = (runs: unknown[]) =>
      new Response(JSON.stringify({ workflow_runs: runs }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    const validApi = ciFastPathApi(REPO, 'tok', async () =>
      makeResponse([
        {
          head_sha: sha,
          head_branch: 'gh-readonly-queue/main/pr-241-1234',
          event: 'merge_group',
          status: 'completed',
          conclusion: 'success',
          path: '.github/workflows/ci.yml',
          head_repository: { full_name: REPO },
        },
      ]),
    );
    await expect(validApi.hasVerifiedMainMergeGroupCi(sha)).resolves.toBe(true);

    const wrongEventApi = ciFastPathApi(REPO, 'tok', async () =>
      makeResponse([
        {
          head_sha: sha,
          head_branch: 'gh-readonly-queue/main/pr-241-1234',
          event: 'pull_request',
          status: 'completed',
          conclusion: 'success',
          path: '.github/workflows/ci.yml',
          head_repository: { full_name: REPO },
        },
      ]),
    );
    await expect(wrongEventApi.hasVerifiedMainMergeGroupCi(sha)).resolves.toBe(false);

    const wrongQueueBranchApi = ciFastPathApi(REPO, 'tok', async () =>
      makeResponse([
        {
          head_sha: sha,
          head_branch: 'gh-readonly-queue/release/pr-242-1234',
          event: 'merge_group',
          status: 'completed',
          conclusion: 'success',
          path: '.github/workflows/ci.yml',
          head_repository: { full_name: REPO },
        },
      ]),
    );
    await expect(wrongQueueBranchApi.hasVerifiedMainMergeGroupCi(sha)).resolves.toBe(false);
  });
});
