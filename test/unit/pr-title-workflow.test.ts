import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vite-plus/test';
import { parse } from 'yaml';
import {
  checkCommitHeader,
  checkCommitMessage,
  extractHeader,
} from '../../scripts/check-commit-msg.ts';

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

const bypasses = [
  'Merge branch main',
  'Revert "add search"',
  'fixup! work',
  'squash! work',
  'amend! work',
];

describe('PR title policy', () => {
  test('runs only on pull requests', () => {
    expect(Object.keys(workflow.on)).toEqual(['pull_request']);
  });

  test.each([
    ['feat: add content cli', true],
    ['fix(search): restore focus', true],
    ['chore!: remove old API', true],
    ['perf(blog): lazy load images', true],
    ['perf(deps): switch to smaller parser', true],
    ['revert: restore previous layout', true],
    ['content: update fixtures', true],
    ['docs: update readme', true],
    ['test: cover title checks', true],
    ['ci: speed up shards', true],
    ['build: cache astro', true],
    ['refactor: extract parser', true],
    ['style: format scripts', true],
    ['fix: '.padEnd(100, 'x'), true],
    ['add content cli', false],
    ['unknown: update', false],
    ['fix: ', false],
    ['fix: restore\nfocus', false],
    ['fix: restore\rfocus', false],
    ['docs: update readme.', false],
    ['fix: '.padEnd(101, 'x'), false],
    ['perf(ci): speed up shards', false],
    ['perf(CI): speed up shards', false],
    ['perf( CI )!: speed up shards', false],
    ['perf(build): cache astro', false],
    ['perf(test): parallelize unit tests', false],
    ['perf(e2e): reuse browser', false],
    ['perf(tooling): faster lint', false],
    ['perf(verify): optimize invariants', false],
    ['perf(git): faster hook', false],
    ...bypasses.map((title) => [title, false] as const),
  ] as const)('checks "%s" in the workflow and PR mode', (title, valid) => {
    const result = checkCommitHeader(title, 'pr');
    expect(result.ok).toBe(valid);
    expect(result.warnings).toEqual([]);
    expect(runTitleScript(title)).toHaveLength(valid ? 0 : 1);
  });
});

describe('commit messages', () => {
  test.each(bypasses)('allows Git-generated header %s', (header) => {
    expect(checkCommitMessage(header)).toEqual({ ok: true, errors: [], warnings: [] });
  });

  test('skips comments and blank lines and stops at the Git scissors line', () => {
    const diff = '# ------------------------ >8 ------------------------\r\nfix: ignore this';
    expect(extractHeader(`# comment\r\n  \r\nfix: restore focus\r\n\nBody\n${diff}`)).toBe(
      'fix: restore focus',
    );
    expect(extractHeader(`\n# comment\n${diff}`)).toBe('');
  });

  test.each([72, 73, 100])('accepts a %i-character header and warns above 72', (length) => {
    const result = checkCommitMessage('fix: '.padEnd(length, 'x'));
    expect(result.ok).toBe(true);
    expect(result.warnings).toHaveLength(length > 72 ? 1 : 0);
  });

  test('warns only about non-runtime perf scopes before opening a PR', () => {
    const result = checkCommitMessage('perf(ci): speed up shards');
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([expect.stringContaining('ci:')]);
    for (const scope of ['deps', 'blog']) {
      expect(checkCommitMessage(`perf(${scope}): reduce bundle size`)).toEqual({
        ok: true,
        errors: [],
        warnings: [],
      });
    }
  });

  test.each(['', 'add search', 'fix: '.padEnd(101, 'x'), 'docs: update readme.'])(
    'rejects "%s"',
    (message) => {
      const result = checkCommitMessage(message);
      expect(result.ok).toBe(false);
      expect(result.errors).toHaveLength(1);
      expect(result.warnings).toEqual([]);
    },
  );

  test('passes the message file and exit status through the Vite+ commit-msg hook', () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'commit-msg-'));
    const file = join(dir.path, 'commit message');
    function runHook(message: string) {
      writeFileSync(file, message);
      return spawnSync('.vite-hooks/_/commit-msg', [file], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, XDG_CONFIG_HOME: dir.path },
      });
    }
    expect(runHook('fix: restore focus')).toMatchObject({ status: 0, stderr: '' });
    expect(runHook('perf(ci): speed up shards')).toMatchObject({
      status: 0,
      stderr: expect.stringContaining('Warning:'),
    });
    expect(runHook('missing prefix')).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('Error:'),
    });
  });
});
