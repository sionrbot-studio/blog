import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, vi } from 'vite-plus/test';
import { formatReleaseFile, type ReleaseFormatRunner } from '../../scripts/release-format';

test('leaves unsupported updates untouched without invoking the formatter', () => {
  const runner = vi.fn<ReleaseFormatRunner>(() => ({ status: 0 }));
  expect(formatReleaseFile('pnpm-lock.yaml', 'lockfileVersion: 9\n', 'vp', runner)).toBe(
    'lockfileVersion: 9\n',
  );
  expect(runner).not.toHaveBeenCalled();
});

test('formats JSON and Markdown files in place through the configured runner', () => {
  const jsonRunner: ReleaseFormatRunner = (_script, file) => {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, `${JSON.stringify(parsed, null, 2)}\n`);
    return { status: 0 };
  };
  expect(
    formatReleaseFile('package.json', '{"name":"example","version":"1.8.4"}', 'vp', jsonRunner),
  ).toBe('{\n  "name": "example",\n  "version": "1.8.4"\n}\n');

  const mdRunner: ReleaseFormatRunner = (_script, file) => {
    const raw = readFileSync(file, 'utf8');
    writeFileSync(file, raw.replace(/\n{3,}/g, '\n\n').replace(/^\* /gm, '- '));
    return { status: 0 };
  };
  expect(
    formatReleaseFile('CHANGELOG.md', '# Changelog\n\n\n* repair release\n', 'vp', mdRunner),
  ).toBe('# Changelog\n\n- repair release\n');
});

test('rejects invalid JSON output even when the formatter exits successfully', () => {
  const corruptRunner: ReleaseFormatRunner = (_script, file) => {
    writeFileSync(file, '[WARN] corrupted JSON');
    return { status: 0 };
  };
  expect(() =>
    formatReleaseFile('package.json', '{"version":"1.8.4"}', 'vp', corruptRunner),
  ).toThrow(/format release update/);
});

test('rejects failed exit codes and runner errors', () => {
  expect(() =>
    formatReleaseFile('CHANGELOG.md', '# Changelog\n', 'vp', () => ({ status: 2 })),
  ).toThrow(/format release update/);

  expect(() =>
    formatReleaseFile('CHANGELOG.md', '# Changelog\n', 'vp', () => ({
      status: null,
      error: new Error('spawn failed'),
    })),
  ).toThrow(/format release update/);
});
