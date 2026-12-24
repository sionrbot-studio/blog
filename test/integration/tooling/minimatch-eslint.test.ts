import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseForESLint } from '@typescript-eslint/parser';
import { ESLint } from 'eslint';
import { expect, test } from 'vite-plus/test';

test('keeps ESLint glob traversal, dotfiles and negated ignores working', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'minimatch-eslint-'));
  try {
    const selected = ['src/nested/file.js', 'src/.config.js', 'src/generated/keep.js'];
    for (const file of [...selected, 'src/generated/skip.js']) {
      await mkdir(join(cwd, file, '..'), { recursive: true });
      await writeFile(join(cwd, file), 'debugger;\n');
    }
    const eslint = new ESLint({
      cwd,
      overrideConfigFile: true,
      overrideConfig: [
        { ignores: ['src/generated/*', '!src/generated/keep.js'] },
        { files: ['**/*.js'], rules: { 'no-debugger': 'error' } },
      ],
    });
    const results = await eslint.lintFiles(['src/**/*.js']);
    expect(results.map((result) => result.filePath).sort()).toEqual(
      selected.map((file) => join(cwd, file)).sort(),
    );
    expect(results.every((result) => result.messages[0]?.ruleId === 'no-debugger')).toBe(true);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('keeps TypeScript ESLint default-project glob matching working', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'minimatch-parser-'));
  try {
    await writeFile(join(cwd, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}');
    const result = parseForESLint('const value: number = 1;', {
      filePath: join(cwd, '.config.ts'),
      tsconfigRootDir: cwd,
      projectService: { allowDefaultProject: ['*.ts'] },
    });
    expect(result.services.program).toBeDefined();
    expect(result.ast.body[0].type).toBe('VariableDeclaration');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
