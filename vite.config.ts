import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite-plus';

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
      'toolchain:check': 'node scripts/update-toolchain.ts check',
      check: 'astro sync && tsrs --noEmit --runExternalCode',
      typecheck: 'tsrs --noEmit --runExternalCode',
      'check:vp': 'TSRS_LINT_RUN_EXTERNAL_CODE=1 vp check',
      'lint:astro': {
        command: 'eslint "**/*.astro" "src/**/*.{ts,js,mjs}"',
        cache: {
          input: [
            { auto: true },
            '!dist/**',
            '!.astro/**',
            '!.lighthouseci/**',
            '!test/test-results/**',
          ],
          output: [],
        },
      },
      lint: ['TSRS_LINT_RUN_EXTERNAL_CODE=1 vp lint .', 'vp run lint:astro'],
      'i18n:check': {
        command: 'x18n check --strict',
        cache: {
          input: [{ auto: true }, '!dist/**', '!.astro/**', '!test/test-results/**'],
          output: [],
        },
      },
      'peers:check': {
        command: 'pnpm peers check --lockfile-only',
        cache: {
          input: ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml'],
          output: [],
        },
      },
      quality: [
        'vp run check',
        'vp run check:vp',
        'vp run lint:astro',
        'vp run i18n:check',
        'vp run peers:check',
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
          input: [{ auto: true }, '!dist/**', '!.astro/**'],
          output: ['dist/**', '.astro/**'],
        },
      },
      'test:integration:cached': {
        command: 'vp test --project integration',
        cache: {
          env: ['SITE_URL'],
          input: [{ auto: true }, '!test/test-results/**'],
          output: [],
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
    '*.astro': ['vp run --no-cache check:vp --fix', 'vp exec eslint --fix'],
    '!(*.astro)': 'vp run --no-cache check:vp --fix',
    'src/{i18n/**,*.{astro,ts},**/*.{astro,ts}}': () => 'vp run i18n:check',
  },
  test: {
    sequence: { shuffle: { files: true } },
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
