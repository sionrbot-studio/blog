import { createRequire } from 'node:module';
import { describe, expect, test } from 'vite-plus/test';
import { isAtLeastVersion } from '../../support/stable-semver';

const rootRequire = createRequire(import.meta.url);
const eslintRequire = createRequire(rootRequire.resolve('eslint'));
const parserRequire = createRequire(rootRequire.resolve('@typescript-eslint/parser'));
const consumers = [
  ['eslint', eslintRequire],
  ['@eslint/config-array', createRequire(eslintRequire.resolve('@eslint/config-array'))],
  [
    '@typescript-eslint/typescript-estree',
    createRequire(parserRequire.resolve('@typescript-eslint/typescript-estree')),
  ],
] as const;

type MatchOptions = {
  optimizationLevel?: number;
  braceExpandMax?: number;
  dot?: boolean;
  flipNegate?: boolean;
};
type Matcher = { match: (path: string, partial?: boolean) => boolean; pattern: string };
type MatcherModule = {
  Minimatch: new (pattern: string, options?: MatchOptions) => Matcher;
  minimatch: (path: string, pattern: string, options?: MatchOptions) => boolean;
  escape: (pattern: string, options?: { windowsPathsNoEscape?: boolean }) => string;
};

describe.each(consumers)('minimatch used by %s', (_name, consumerRequire) => {
  const { Minimatch, minimatch, escape } = consumerRequire('minimatch') as MatcherModule;

  test('resolves a patched version on this dependency edge (>= 11.0.10)', () => {
    const version = consumerRequire('minimatch/package.json').version as string;
    expect(isAtLeastVersion(version, [11, 0, 10]), `minimatch@${version} must be >= 11.0.10`).toBe(
      true,
    );
  });

  test('escapes leading negation, comments, and backslashes safely across brace expansion', () => {
    for (const literal of ['!secret.txt', '#notes.md']) {
      const escaped = escape(literal);
      expect(minimatch(literal, escaped)).toBe(true);
      expect(minimatch('other.txt', escaped)).toBe(false);
    }

    const escapedWithBraces = `${escape('x\\*')}.{js,ts}`;
    expect(minimatch('x\\*.ts', escapedWithBraces)).toBe(true);
    expect(minimatch('x\\other.ts', escapedWithBraces)).toBe(false);
  });

  test('rejects globstar-parent amplification beyond the configured limit', () => {
    // Small even on the vulnerable version: 32 patterns instead of the allowed 8.
    for (const prefix of ['', 'src/']) {
      const pattern = prefix + Array(5).fill('**/../a/b').join('/');
      expect(() => new Minimatch(pattern, { optimizationLevel: 2, braceExpandMax: 8 })).toThrow(
        RangeError,
      );
    }
  });

  test('preserves legitimate optimized matches below the limit', () => {
    const matcher = new Minimatch('**/../a/b/**/../c/d', {
      optimizationLevel: 2,
      braceExpandMax: 8,
    });
    expect(matcher.match('../a/b/../c/d')).toBe(true);
    expect(matcher.match('x/a/b/y/c/d')).toBe(true);
    expect(matcher.match('x/a/b/y/c/other')).toBe(false);
  });

  test('preserves the options used by linting', () => {
    const matcher = new Minimatch('src/**/*.{ts,js}', { dot: true });
    expect(matcher.pattern).toBe('src/**/*.{ts,js}');
    expect(matcher.match('src/nested', true)).toBe(true);
    expect(matcher.match('other/nested', true)).toBe(false);
    expect(matcher.match('src/.config.ts')).toBe(true);
    expect(matcher.match('src/nested/file.css')).toBe(false);
    expect(minimatch('.config.ts', '*.ts', { dot: true })).toBe(true);
    expect(minimatch('src/file.ts', 'src/@(file|other).ts')).toBe(true);
    const negated = new Minimatch('!src/keep.ts', { dot: true, flipNegate: true });
    expect(negated.match('src/keep.ts')).toBe(true);
    expect(negated.match('src/other.ts')).toBe(false);
  });
});
