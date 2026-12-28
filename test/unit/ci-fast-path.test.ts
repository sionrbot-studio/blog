import { describe, expect, test, vi } from 'vite-plus/test';
import { classifyCiScope, type PullRequestScopeEvent } from '../../scripts/ci-fast-path.ts';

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

describe('classifyCiScope pre-git guards', () => {
  test('always requires full CI for non-pull_request events, invalid repositories, fork PRs, and incomplete SHAs', () => {
    expect(
      classifyCiScope({
        cwd: '/nonexistent',
        repository: REPO,
        eventName: 'merge_group',
        event: prEvent('main', BASE_SHA, 'feature', HEAD_SHA),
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
        event: prEvent('main', BASE_SHA, 'feature', HEAD_SHA),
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
        event: prEvent('main', BASE_SHA, 'feature', HEAD_SHA, 'fork/blog'),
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
        event: prEvent('main', 'short-sha', 'feature', HEAD_SHA),
      }),
    ).toEqual({
      scope: 'full',
      reason: 'not a same-repository pull request with complete SHAs',
    });
  });
});

describe('documentation scope', () => {
  function classify(diff: string, parents = `merge ${BASE_SHA} ${HEAD_SHA}`) {
    const runGit = vi
      .fn<() => string>()
      .mockReturnValueOnce(parents)
      .mockReturnValueOnce(diff)
      .mockReturnValue(`100644 blob hash\t${diff.split('\0')[1]}\0`);
    return classifyCiScope({
      cwd: process.cwd(),
      repository: REPO,
      eventName: 'pull_request',
      event: prEvent('main', BASE_SHA, 'docs', HEAD_SHA),
      runGit,
    }).scope;
  }

  test('requires both merge parents in order', () => {
    expect(classify('M\0README.md\0')).toBe('docs-only');
    expect(classify('M\0README.md\0', `merge ${HEAD_SHA} ${BASE_SHA}`)).toBe('full');
  });

  test.each(['', 'M\0README.md', 'R100\0README.md\0', 'T\0README.md\0', 'A\0README.md\0M\0'])(
    'rejects empty or unsupported diff %j',
    (diff) => {
      expect(classify(diff)).toBe('full');
    },
  );
  test.each([
    'src/content/post.md',
    '.agents/guide.md',
    'test/note.md',
    'other.md',
    'docs/file.mdx',
    'docs/guide.js',
    'docs.md',
  ])('rejects %s', (path) => {
    expect(classify(`M\0${path}\0`)).toBe('full');
  });
});
