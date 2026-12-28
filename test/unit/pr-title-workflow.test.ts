import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, test, vi } from 'vite-plus/test';
import { releaseVersionBranch } from '../../scripts/ci-fast-path.ts';

const workflow = readFileSync(
  new URL('../../.github/workflows/pr-title.yml', import.meta.url),
  'utf8',
);
const scriptBlock = workflow
  .split('          script: |\n')[1]!
  .split('\n')
  .map((line) => line.replace(/^            /, ''))
  .join('\n');

const sha = 'a'.repeat(40);

async function runTitleScript(options: {
  eventName: 'pull_request' | 'merge_group';
  pullRequest?: { title: string; baseRef: string; headRef: string };
  queuedPrs?: { headSha: string; number: number; title: string; headRefName: string }[];
}) {
  const failures: string[] = [];
  const core = {
    info: vi.fn(),
    setFailed: (message: string) => failures.push(message),
  };
  const github = {
    graphql: vi.fn(async () => ({
      repository: {
        mergeQueue: {
          entries: {
            nodes: (options.queuedPrs ?? []).map((entry) => ({
              headCommit: { oid: entry.headSha },
              pullRequest: {
                number: entry.number,
                title: entry.title,
                headRefName: entry.headRefName,
              },
            })),
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      },
    })),
  };
  const context = {
    eventName: options.eventName,
    sha,
    repo: { owner: 'owner', repo: 'blog' },
    payload:
      options.eventName === 'merge_group'
        ? { merge_group: { base_ref: 'refs/heads/main', head_sha: sha } }
        : {
            pull_request: {
              title: options.pullRequest!.title,
              base: { ref: options.pullRequest!.baseRef },
              head: { ref: options.pullRequest!.headRef },
            },
          },
  };

  await (runInNewContext(`(async () => {\n${scriptBlock}\n})()`, {
    github,
    context,
    core,
  }) as Promise<void>);
  return { failures, info: core.info, graphql: github.graphql };
}

describe('PR title and Merge Queue policy', () => {
  test('allows Conventional Commit PRs in the main merge queue and rejects non-conventional titles', async () => {
    const valid = await runTitleScript({
      eventName: 'merge_group',
      queuedPrs: [
        {
          headSha: sha,
          number: 150,
          title: 'feat: add reading time',
          headRefName: 'feat/reading-time',
        },
      ],
    });
    expect(valid.failures).toEqual([]);
    expect(valid.graphql).toHaveBeenCalledTimes(1);
    expect(valid.info).toHaveBeenCalledExactlyOnceWith(
      `Checking title of PR #150 for queue SHA ${sha}.`,
    );

    const invalid = await runTitleScript({
      eventName: 'merge_group',
      queuedPrs: [
        {
          headSha: sha,
          number: 151,
          title: 'update readme',
          headRefName: 'docs/readme',
        },
      ],
    });
    expect(invalid.failures).toHaveLength(1);
    expect(invalid.failures[0]).toContain('Conventional Commit');
  });

  test('keeps the release-please version branch name stable', () => {
    expect(releaseVersionBranch).toBe('release-please--branches--main--components--sionrbot-blog');
  });

  test('enforces Conventional Commit titles on main and release-please version PR format', async () => {
    const valid = [
      { title: 'feat: add content cli', baseRef: 'main', headRef: 'feat/content-cli' },
      { title: 'fix(search): restore focus', baseRef: 'main', headRef: 'fix/search' },
      { title: 'chore(main): release 1.14.0', baseRef: 'main', headRef: releaseVersionBranch },
      { title: 'chore(release): release 1.14.0', baseRef: 'main', headRef: releaseVersionBranch },
    ];
    for (const pullRequest of valid) {
      const { failures, info, graphql } = await runTitleScript({
        eventName: 'pull_request',
        pullRequest,
      });
      expect(failures).toEqual([]);
      expect(graphql).not.toHaveBeenCalled();
      expect(info).not.toHaveBeenCalled();
    }

    const invalid = [
      { title: 'add content cli', baseRef: 'main', headRef: 'feat/content-cli' },
      { title: 'chore: release 1.14.0', baseRef: 'main', headRef: releaseVersionBranch },
      { title: 'feat: release 1.14.0', baseRef: 'main', headRef: releaseVersionBranch },
    ];
    for (const pullRequest of invalid) {
      const { failures, info, graphql } = await runTitleScript({
        eventName: 'pull_request',
        pullRequest,
      });
      expect(failures.length).toBeGreaterThan(0);
      expect(graphql).not.toHaveBeenCalled();
      expect(info).not.toHaveBeenCalled();
    }
  });
});
