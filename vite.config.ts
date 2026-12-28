import { createHash } from 'node:crypto';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite-plus';
import type { TestSpecification, Vitest } from 'vite-plus/test/node';

// Allow Vite+'s tsrs-lint to load the .astro mapper registered in tsconfig.json.
process.env.TSRS_LINT_RUN_EXTERNAL_CODE = '1';

/**
 * Measured warm durations (seconds) for `test/integration/` files, used to partition
 * `--shard=i/n` evenly via Greedy LPT instead of Vitest's default SHA-1 slice.
 * Any newly added file not listed here defaults to weight `1` and is still placed
 * deterministically into the lightest shard.
 */
export const buildFileWeights: Readonly<Record<string, number>> = {
  'test/integration/search.test.ts': 8.4,
  'test/integration/pagination.test.ts': 5.6,
  'test/integration/base-path.test.ts': 4.9,
  'test/integration/tooling/interruption.test.ts': 3.7,
  'test/integration/external-content.test.ts': 3.4,
  'test/integration/publication.test.ts': 3.1,
  'test/integration/tooling/isolation.test.ts': 2.2,
  'test/integration/schema.test.ts': 2.2,
  'test/integration/seo.test.ts': 1.5,
  'test/integration/tooling/x18n-tooling.test.ts': 1.4,
  'test/integration/i18n.test.ts': 1.3,
  'test/integration/navigation-config.test.ts': 1.2,
  'test/integration/tooling/ci-fast-path-git.test.ts': 1.2,
  'test/integration/tooling/release-format-cli.test.ts': 1.2,
  'test/integration/rendering.test.ts': 1.1,
  'test/integration/page-math.test.ts': 1.1,
  'test/integration/tooling/test-style-lint.test.ts': 0.7,
  'test/integration/tooling/astro-prefer-const.test.ts': 0.7,
  'test/integration/tooling/eslint-rules.test.ts': 0.3,
  'test/integration/tooling/ci-workflow.test.ts': 0.2,
  'test/integration/tooling/minimatch-eslint.test.ts': 0.2,
  'test/integration/tooling/build-sequencer.test.ts': 0.1,
  'test/integration/tooling/e2e-and-lighthouse-cli.test.ts': 0.1,
  'test/integration/routes.test.ts': 0.1,
};

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/');
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function weightForBuildFile(relativePath: string): number {
  return buildFileWeights[normalizePath(relativePath)] ?? 1;
}

export function sortBuildFiles<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  return [...items].sort((a, b) => {
    const keyA = normalizePath(keyOf(a));
    const keyB = normalizePath(keyOf(b));
    return weightForBuildFile(keyB) - weightForBuildFile(keyA) || compareStrings(keyA, keyB);
  });
}

export function partitionBuildFiles<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  index: number,
  count: number,
): T[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`Invalid shard count: ${count}`);
  }
  if (!Number.isInteger(index) || index < 1 || index > count) {
    throw new Error(`Invalid shard index ${index} for count ${count}`);
  }
  const ordered = sortBuildFiles(items, keyOf);
  const buckets: T[][] = Array.from({ length: count }, () => []);
  const loads = Array.from({ length: count }, () => 0);
  for (const item of ordered) {
    let lightest = 0;
    for (let i = 1; i < count; i++) {
      if (loads[i]! < loads[lightest]!) lightest = i;
    }
    buckets[lightest]!.push(item);
    loads[lightest]! += weightForBuildFile(keyOf(item));
  }
  return buckets[index - 1]!;
}

function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const result = [...items];
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

function defaultHashShard(
  files: TestSpecification[],
  root: string,
  index: number,
  count: number,
): TestSpecification[] {
  const shardSize = Math.ceil(files.length / count);
  const start = shardSize * (index - 1);
  const end = shardSize * index;
  return files
    .map((spec) => {
      const specPath = normalizePath(resolve(root, spec.moduleId)).slice(
        normalizePath(root).length,
      );
      return {
        spec,
        hash: createHash('sha1').update(specPath).digest('hex'),
      };
    })
    .sort((a, b) => compareStrings(a.hash, b.hash))
    .slice(start, end)
    .map(({ spec }) => spec);
}

export class BuildBalancedSequencer {
  private readonly ctx: Vitest;

  constructor(ctx: Vitest) {
    this.ctx = ctx;
  }

  private relativePath(spec: TestSpecification): string {
    return normalizePath(relative(this.ctx.config.root, spec.moduleId));
  }

  async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const shard = this.ctx.config.shard;
    if (!shard) return files;
    if (files.length > 0 && files.every((spec) => spec.project.name === 'integration')) {
      return partitionBuildFiles(
        files,
        (spec) => this.relativePath(spec),
        shard.index,
        shard.count,
      );
    }
    return defaultHashShard(files, this.ctx.config.root, shard.index, shard.count);
  }

  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const byGroup = new Map<number, TestSpecification[]>();
    for (const spec of files) {
      const order = spec.project.config.sequence.groupOrder;
      const group = byGroup.get(order);
      if (group) group.push(spec);
      else byGroup.set(order, [spec]);
    }
    const sortedGroups = [...byGroup.entries()].sort(([a], [b]) => a - b);
    const seed = this.ctx.config.sequence.seed;
    const output: TestSpecification[] = [];
    for (const [, group] of sortedGroups) {
      const buildSpecs = group.filter((spec) => spec.project.name === 'integration');
      const otherSpecs = group.filter((spec) => spec.project.name !== 'integration');
      if (otherSpecs.length > 0) {
        const canonical = [...otherSpecs].sort(
          (a, b) =>
            compareStrings(a.project.name, b.project.name) ||
            compareStrings(a.moduleId, b.moduleId) ||
            compareStrings(a.pool, b.pool),
        );
        output.push(...shuffleWithSeed(canonical, seed));
      }
      if (buildSpecs.length > 0) {
        output.push(...sortBuildFiles(buildSpecs, (spec) => this.relativePath(spec)));
      }
    }
    return output;
  }
}

const astroStubAliases = {
  'astro:i18n': fileURLToPath(new URL('./test/support/astro-i18n.stub.ts', import.meta.url)),
  'astro:content': fileURLToPath(new URL('./test/support/astro-content.stub.ts', import.meta.url)),
};

const sharedWorkers = {
  isolate: false,
  restoreMocks: true,
  unstubEnvs: true,
  unstubGlobals: true,
  setupFiles: ['test/support/reset-test-state.ts'],
  sequence: { shuffle: { tests: true } },
};

// ESLint also checks .astro files with the Astro parser and client-side processor.
export default defineConfig({
  run: {
    tasks: {
      check: 'astro sync && tsc --noEmit --runExternalCode',
      'lint:astro': 'eslint "**/*.astro" "src/**/*.{ts,js,mjs}"',
      lint: ['vp lint .', 'vp run lint:astro'],
      'i18n:check': 'x18n check --strict',
      quality: [
        'vp run check',
        'vp check',
        'vp run lint:astro',
        'vp run i18n:check',
        'node scripts/content.ts check --dir src/content',
        'node scripts/verify-release-pins.ts',
        'node scripts/verify-static-invariants.ts',
      ],
      verify: [
        'vp run quality',
        'vp run test:unit',
        'vp run test:property',
        'vp run test:unit:tz',
        'vp run audit',
        'vp run build',
        'node scripts/check-production-output.ts dist "${SITE_URL:-https://sionrbot.xyz/}"',
        'vp run test:integration:ci',
        'vp run links:check:ci',
        'vp run lighthouse:ci',
      ],
      'verify:e2e': [
        'vp run test:e2e --variant default --strict-cache',
        'vp run test:e2e --variant i18n --strict-cache',
        'vp run test:e2e --variant rendering --strict-cache',
      ],
      'test:unit': 'vp test --project unit',
      'test:property': 'vp test --project property',
      'test:unit:tz': 'node test/support/run-date-timezones.ts',
      build: {
        command: 'astro build',
        cache: {
          env: ['SITE_URL', 'CONTENT_DIR'],
          input: [{ auto: true }, '!dist/**'],
          output: ['dist/**'],
        },
      },
      'test:build': {
        command: 'vp test --project integration',
        dependsOn: ['build'],
        cache: false,
      },
      'test:integration': {
        command: 'vp test --project integration',
        dependsOn: ['build'],
        cache: false,
      },
      'test:e2e:live': {
        command: 'node test/E2E/support/run-e2e.ts live',
        dependsOn: ['build'],
        cache: false,
      },
      'test:e2e:reading': {
        command: 'e2e run --config test/E2E/e2e.config.ts',
        dependsOn: ['build'],
        cache: false,
      },
      lighthouse: {
        command: 'node scripts/run-lighthouse.ts',
        dependsOn: ['build'],
        cache: false,
      },
      'links:check': {
        command: 'vp run links:check:ci',
        dependsOn: ['build'],
        cache: false,
      },
    },
  },
  staged: {
    // Keep .astro files disjoint from !(*.astro) so lint-staged never writes them concurrently.
    '*.astro': ['vp check --fix', 'vp exec eslint --fix'],
    '!(*.astro)': 'vp check --fix',
    'src/{i18n/**,*.{astro,ts},**/*.{astro,ts}}': () => 'vp run i18n:check',
  },
  test: {
    sequence: { shuffle: { files: true }, sequencer: BuildBalancedSequencer },
    projects: [
      {
        test: {
          ...sharedWorkers,
          name: 'unit',
          include: ['test/unit/**/*.test.ts'],
          alias: astroStubAliases,
        },
      },
      {
        test: {
          ...sharedWorkers,
          name: 'property',
          include: ['test/property/**/*.property.test.ts'],
          alias: astroStubAliases,
        },
      },
      {
        test: {
          ...sharedWorkers,
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          // Fixtures own their sources, output and caches; match 4-vCPU runners without oversubscribing.
          fileParallelism: true,
          maxWorkers: 3,
          sequence: { ...sharedWorkers.sequence, groupOrder: 1 },
          testTimeout: 180_000,
          hookTimeout: 180_000,
        },
      },
    ],
  },
  lint: {
    plugins: ['oxc', 'typescript', 'unicorn'],
    jsPlugins: [
      {
        name: 'vite-plus',
        specifier: 'vite-plus/oxlint-plugin',
      },
    ],
    categories: {
      correctness: 'warn',
    },
    env: {
      builtin: true,
    },
    ignorePatterns: [
      'dist/',
      '.astro/',
      '.cloudflare/',
      '**/.cloudflare/',
      'node_modules/',
      'test/test-results/',
      '.vitest/',
      '.e2e/',
    ],
    rules: {
      'no-array-constructor': 'error',
      'no-restricted-globals': [
        'error',
        { name: 'it', message: 'Use test instead of it to define tests.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'vite-plus/test',
              importNames: ['it'],
              message: 'Use test instead of it to define tests.',
            },
            {
              name: 'vitest',
              importNames: ['it'],
              message: 'Use test instead of it to define tests.',
            },
            {
              name: '@e2e-dev/web',
              importNames: ['it'],
              message: 'Use test instead of it to define tests.',
            },
            {
              name: 'node:test',
              importNames: ['it'],
              message: 'Use test instead of it to define tests.',
            },
          ],
        },
      ],
      'no-unused-expressions': 'error',
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^$', varsIgnorePattern: '^$', reportVarsOnlyUsedAsTypes: true },
      ],
      'typescript/ban-ts-comment': 'error',
      'typescript/no-duplicate-enum-values': 'error',
      'typescript/no-empty-object-type': 'error',
      'typescript/no-explicit-any': 'error',
      'typescript/no-extra-non-null-assertion': 'error',
      'typescript/no-misused-new': 'error',
      'typescript/no-namespace': 'error',
      'typescript/no-non-null-asserted-optional-chain': 'error',
      'typescript/no-require-imports': 'error',
      'typescript/no-this-alias': 'error',
      'typescript/no-unnecessary-type-constraint': 'error',
      'typescript/no-unsafe-declaration-merging': 'error',
      'typescript/no-unsafe-function-type': 'error',
      'typescript/no-wrapper-object-types': 'error',
      'typescript/prefer-as-const': 'error',
      'typescript/prefer-namespace-keyword': 'error',
      'typescript/triple-slash-reference': 'error',
      'vite-plus/prefer-vite-plus-imports': 'error',
    },
    overrides: [
      {
        files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
        rules: {
          'constructor-super': 'off',
          'getter-return': 'off',
          'no-class-assign': 'off',
          'no-const-assign': 'off',
          'no-dupe-class-members': 'off',
          'no-dupe-keys': 'off',
          'no-func-assign': 'off',
          'no-import-assign': 'off',
          'no-new-native-nonconstructor': 'off',
          'no-obj-calls': 'off',
          'no-redeclare': 'off',
          'no-setter-return': 'off',
          'no-this-before-super': 'off',
          'no-undef': 'off',
          'no-unreachable': 'off',
          'no-unsafe-negation': 'off',
          'no-var': 'error',
          'no-with': 'off',
          'prefer-const': 'error',
          'prefer-rest-params': 'error',
          'prefer-spread': 'error',
        },
      },
      {
        files: ['**/*.astro'],
        rules: {
          'no-var': 'error',
          // ESLint's Astro parser sees assignments in template expressions.
          'prefer-const': 'off',
          'prefer-rest-params': 'error',
          'prefer-spread': 'error',
        },
      },
      {
        files: ['**/*.cjs'],
        rules: {
          'typescript/no-require-imports': 'off',
        },
      },
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {
    singleQuote: true,
    printWidth: 100,
    sortPackageJson: false,
    sortTailwindcss: {
      stylesheet: './src/styles/global.css',
    },
    astro: {},
    associations: [
      {
        files: ['*.astro'],
        language: 'astro',
      },
    ],
    ignorePatterns: [
      'dist/',
      '.astro/',
      '.cloudflare/',
      '**/.cloudflare/',
      'pnpm-lock.yaml',
      'test/test-results/',
      '.vitest/',
      '.e2e/',
      '.agents/skills/e2e/',
    ],
  },
});
