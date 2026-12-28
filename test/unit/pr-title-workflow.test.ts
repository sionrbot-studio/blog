import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vite-plus/test';
import { parse } from 'yaml';

const workflow = parse(readFileSync('.github/workflows/pr-title.yml', 'utf8'));
const script = workflow.jobs.title.steps[0].with.script;

function runTitleScript(title: string) {
  const failures: string[] = [];
  const pullRequest = { title };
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

  test.each(['feat: add content cli', 'fix(search): restore focus', 'chore!: remove old API'])(
    'accepts %s',
    (title) => {
      expect(runTitleScript(title)).toEqual([]);
    },
  );

  test.each(['add content cli', 'unknown: update', 'fix: '])('rejects %s', (title) => {
    expect(runTitleScript(title)).toHaveLength(1);
  });
});
