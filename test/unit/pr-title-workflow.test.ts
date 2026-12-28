import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vite-plus/test';
import { parse } from 'yaml';
import { releaseVersionBranch } from '../../scripts/ci-fast-path.ts';

const workflow = parse(readFileSync('.github/workflows/pr-title.yml', 'utf8'));
const script = workflow.jobs.title.steps[0].with.script;

function runTitleScript(title: string, headRef: string) {
  const failures: string[] = [];
  const pullRequest = { title, base: { ref: 'main' }, head: { ref: headRef } };
  runInNewContext(`(() => {\n${script}\n})()`, {
    context: { payload: { pull_request: pullRequest } },
    core: { setFailed: (message: string) => failures.push(message) },
  });
  return failures;
}

describe('PR title policy', () => {
  test('runs only on pull requests', () => {
    expect(Object.keys(workflow.on)).toEqual(['pull_request']);
  });

  test('keeps the release-please version branch name stable', () => {
    expect(releaseVersionBranch).toBe('release-please--branches--main--components--sionrbot-blog');
  });

  test.each([
    ['feat: add content cli', 'feat/content-cli'],
    ['fix(search): restore focus', 'fix/search'],
    ['chore(main): release 1.14.0', releaseVersionBranch],
  ])('accepts %s', (title, headRef) => {
    expect(runTitleScript(title, headRef)).toEqual([]);
  });

  test.each([
    ['add content cli', 'feat/content-cli'],
    ['chore: release 1.14.0', releaseVersionBranch],
    ['chore(release): release 1.14.0', releaseVersionBranch],
    ['feat: release 1.14.0', releaseVersionBranch],
  ])('rejects %s', (title, headRef) => {
    expect(runTitleScript(title, headRef)).toHaveLength(1);
  });
});
