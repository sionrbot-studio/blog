import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';

const project = new URL('../../../', import.meta.url);

test('lint enforces test instead of it for test definitions without blocking local identifiers', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'test-style-lint-'));
  try {
    for (const name of ['vite.config.ts', 'package.json', 'tsconfig.json']) {
      copyFileSync(new URL(name, project), join(cwd, name));
    }
    symlinkSync(new URL('node_modules', project), join(cwd, 'node_modules'), 'junction');

    const importedIt = join(cwd, 'imported.test.ts');
    writeFileSync(
      importedIt,
      "import { expect, it } from 'vite-plus/test';\nit('rejects it', () => {\n  expect(1).toBe(1);\n});\n",
    );
    const importedResult = spawnSync('vp', ['lint', importedIt], { cwd, encoding: 'utf8' });
    expect(importedResult.status).not.toBe(0);
    expect(importedResult.stdout + importedResult.stderr).toContain('no-restricted-imports');

    const globalIt = join(cwd, 'global.test.ts');
    writeFileSync(globalIt, "it('rejects global it', () => {});\n");
    const globalResult = spawnSync('vp', ['lint', globalIt], { cwd, encoding: 'utf8' });
    expect(globalResult.status).not.toBe(0);
    expect(globalResult.stdout + globalResult.stderr).toContain('no-restricted-globals');

    const validTest = join(cwd, 'valid.test.ts');
    writeFileSync(
      validTest,
      "import { expect, test } from 'vite-plus/test';\ntest('accepts test', () => {\n  const double = (it: number) => it * 2;\n  expect(double(2)).toBe(4);\n});\n",
    );
    const validResult = spawnSync('vp', ['lint', validTest], { cwd, encoding: 'utf8' });
    expect(validResult.status, validResult.stdout + validResult.stderr).toBe(0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
