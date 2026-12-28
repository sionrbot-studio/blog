import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vite-plus/test';

interface ToolResult {
  diagnostics: { code: string; severity: string; file?: string }[];
  errors: { name: string }[];
}

// Probe the installed CLI and production config in an isolated, minimal project.
// The real dictionaries and pages are never mutated.
describe('x18n integration probes', () => {
  const root = process.cwd();
  let fixture: string;
  const write = (path: string, value: string) => writeFileSync(join(fixture, path), value);
  const dictionary = (locale: string, values: Record<string, string>) =>
    write(`src/i18n/${locale}.ts`, `export default ${JSON.stringify(values)};`);
  const reset = () => {
    dictionary('en', { hello: 'Hello {name}', home: 'Home' });
    dictionary('zh-Hans', { hello: '你好 {name}', home: '首页' });
    write('src/probe.astro', '---\nconst labels = [t.hello, t.home];\n---\n');
  };
  const run = (...args: string[]) => {
    const processResult = spawnSync(
      process.execPath,
      [join(root, 'node_modules/@x18n/cli/bin.mjs'), ...args, '--root', fixture, '--json'],
      { encoding: 'utf8' },
    );
    expect(processResult.error).toBeUndefined();
    expect(processResult.signal).toBeNull();
    return { exit: processResult.status, result: JSON.parse(processResult.stdout) as ToolResult };
  };
  const check = (code?: string) => {
    const { exit, result } = run('check', '--strict');
    expect(result.errors).toEqual([]);
    expect(exit).toBe(code ? 1 : 0);
    expect(result.diagnostics.map((item) => item.code)).toEqual(code ? [code] : []);
    return result;
  };

  beforeAll(() => {
    fixture = mkdtempSync(join(tmpdir(), 'sionrbot-x18n-'));
    mkdirSync(join(fixture, 'src/i18n'), { recursive: true });
    mkdirSync(join(fixture, 'src/utils'), { recursive: true });
    symlinkSync(join(root, 'node_modules'), join(fixture, 'node_modules'), 'dir');
    copyFileSync(join(root, 'x18n.config.ts'), join(fixture, 'x18n.config.ts'));
    copyFileSync(join(root, 'src/i18n/locales.ts'), join(fixture, 'src/i18n/locales.ts'));
    copyFileSync(join(root, 'src/utils/base-path.ts'), join(fixture, 'src/utils/base-path.ts'));
    write('package.json', '{"type":"module"}');
  });
  afterAll(() => rmSync(fixture, { recursive: true, force: true }));

  test('accepts the valid baseline and finds an unknown Astro property reference', () => {
    reset();
    check();
    write('src/probe.astro', '---\nconst labels = [t.hello, t.home, t.missing];\n---\n');
    const result = check('missing-key');
    expect(JSON.stringify(result.diagnostics)).toContain('src/probe.astro');
    expect(JSON.stringify(result.diagnostics)).toContain('missing');
  });
  test('detects placeholder changes but permits repeated placeholders', () => {
    reset();
    dictionary('zh-Hans', { hello: '你好 {wrong}', home: '首页' });
    check('placeholder-mismatch');
    dictionary('zh-Hans', { hello: '你好 {name} {name}', home: '首页' });
    check();
  });
});
