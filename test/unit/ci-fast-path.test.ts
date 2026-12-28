import { execFileSync } from 'node:child_process';
import { describe, expect, test, vi } from 'vite-plus/test';
import {
  classifyCiScope,
  isReleaseMetaPackageDiff,
  releaseVersionBranch,
  type PullRequestScopeEvent,
} from '../../scripts/ci-fast-path.ts';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const REPO = 'sionrbot-studio/blog';
const BASE_SHA = 'a'.repeat(40);
const HEAD_SHA = 'b'.repeat(40);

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

describe('isReleaseMetaPackageDiff', () => {
  test('accepts package.json diffs that only change version to a stable semver', () => {
    const base = JSON.stringify({ name: 'blog', version: '1.13.0', scripts: { a: '1' } });
    const head = JSON.stringify({ name: 'blog', version: '1.13.1', scripts: { a: '1' } });
    expect(isReleaseMetaPackageDiff(base, head)).toEqual({ ok: true, version: '1.13.1' });
  });

  test('rejects package.json changes to scripts, dependencies, malformed JSON, or invalid versions', () => {
    const base = JSON.stringify({ name: 'blog', version: '1.13.0', scripts: { a: '1' } });
    const changedScripts = JSON.stringify({ name: 'blog', version: '1.13.1', scripts: { a: '2' } });
    expect(isReleaseMetaPackageDiff(base, changedScripts).ok).toBe(false);

    const prerelease = JSON.stringify({
      name: 'blog',
      version: '1.13.1-rc.1',
      scripts: { a: '1' },
    });
    expect(isReleaseMetaPackageDiff(base, prerelease).ok).toBe(false);
    expect(isReleaseMetaPackageDiff('{bad', base).ok).toBe(false);
    expect(isReleaseMetaPackageDiff('[]', base).ok).toBe(false);
  });
});

test('falls back to full CI when Git cannot read the base package blob', () => {
  vi.mocked(execFileSync)
    .mockReturnValueOnce(`merge ${BASE_SHA} ${HEAD_SHA}`)
    .mockReturnValueOnce('M\0package.json\0')
    .mockReturnValueOnce('100644 blob hash\tpackage.json')
    .mockReturnValueOnce('{"version":"1.2.3"}')
    .mockReturnValueOnce('{".":"1.2.3"}')
    .mockImplementationOnce((_command, args) => {
      if (!Array.isArray(args) || !args.includes(`${BASE_SHA}:package.json`)) return '';
      throw new Error('missing blob');
    });
  expect(
    classifyCiScope({
      cwd: process.cwd(),
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('main', BASE_SHA, releaseVersionBranch, HEAD_SHA),
    }),
  ).toEqual({ scope: 'full', reason: 'fallback to full: unable to read base package.json' });
});

describe('classifyCiScope pre-git guards', () => {
  test('always requires full CI for non-pull_request events, invalid repositories, fork PRs, and incomplete SHAs', () => {
    expect(
      classifyCiScope({
        cwd: '/nonexistent',
        repository: REPO,
        eventName: 'merge_group',
        event: prEvent('main', BASE_SHA, releaseVersionBranch, HEAD_SHA),
      }),
    ).toEqual({
      scope: 'full',
      reason: 'event "merge_group" requires full CI',
    });

    expect(
      classifyCiScope({
        cwd: '/nonexistent',
        repository: 'not a repo',
        eventName: 'pull_request',
        event: prEvent('main', BASE_SHA, releaseVersionBranch, HEAD_SHA),
      }),
    ).toEqual({
      scope: 'full',
      reason: 'invalid repository identifier',
    });

    expect(
      classifyCiScope({
        cwd: '/nonexistent',
        repository: REPO,
        eventName: 'pull_request',
        event: prEvent('main', BASE_SHA, releaseVersionBranch, HEAD_SHA, 'fork/blog'),
      }),
    ).toEqual({
      scope: 'full',
      reason: 'not a same-repository pull request with complete SHAs',
    });

    expect(
      classifyCiScope({
        cwd: '/nonexistent',
        repository: REPO,
        eventName: 'pull_request',
        event: prEvent('main', 'short-sha', releaseVersionBranch, HEAD_SHA),
      }),
    ).toEqual({
      scope: 'full',
      reason: 'not a same-repository pull request with complete SHAs',
    });
  });
});
