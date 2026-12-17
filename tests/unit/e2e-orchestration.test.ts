import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, test, vi } from 'vite-plus/test';
import e2eDefaultConfig from '../../e2e.config.ts';
import {
  buildLighthousePasses,
  parseLighthouseArgs,
  parseLighthouseShard,
  runLighthouse,
} from '../../scripts/run-lighthouse.ts';
import { resolvePreviewUrl } from '../../scripts/verify-preview-browser.ts';
import { projectRoot } from '../support/build-fixture.ts';
import { areasFilter, prDecisionFilter } from '../support/e2e-filters.ts';
import { contactAction, newsletterAction } from '../support/e2e-forms.ts';
import {
  assertBuiltDist,
  deterministicWorkers,
  directE2EConfig,
  e2eCacheDir,
  e2eConfiguration,
  e2eProjectId,
  e2eRoutingTags,
  targetExcludeTags,
  validateE2EManifest,
  type E2EManifest,
} from '../support/e2e-targets.ts';
import { configureFormsConfig } from '../support/e2e-variants.ts';
import { detectVariantRoutingTags, parseE2EArgs, planTargetRuns } from '../support/run-e2e.ts';

function validManifest(overrides: Partial<E2EManifest> = {}): E2EManifest {
  const mode = overrides.mode ?? 'deterministic';
  const variant = overrides.variant ?? 'default';
  const root = overrides.root ?? projectRoot;
  return {
    mode,
    variant,
    siteUrl: 'https://sionrbot.xyz/',
    sourceSha: 'a'.repeat(40),
    sourceDirty: false,
    root,
    port: 43210,
    dist: join(root, 'dist'),
    testsGlob: `tests/e2e/${mode}/${variant}/**/*.e2e.ts`,
    reportDir: join(projectRoot, '.e2e', 'runs', 'latest', mode, variant),
    ...overrides,
  };
}

describe('parseE2EArgs', () => {
  test('selects expected defaults for deterministic, ai, and live entries', () => {
    expect(parseE2EArgs(['deterministic'])).toEqual({
      mode: 'deterministic',
      variant: 'default',
      list: false,
      archive: false,
      forwarded: ['--target', 'desktop,narrow'],
    });
    expect(parseE2EArgs(['ai'])).toEqual({
      mode: 'ai',
      variant: 'rendering',
      list: false,
      archive: false,
      forwarded: ['--target', 'desktop,narrow'],
    });
    expect(parseE2EArgs(['live'])).toEqual({
      mode: 'live',
      list: false,
      archive: false,
      forwarded: ['--target', 'desktop,narrow'],
    });
    expect(parseE2EArgs(['live', '--', '--retries', '1', '--no-cache'])).toEqual({
      mode: 'live',
      list: false,
      archive: false,
      forwarded: ['--retries', '1', '--no-cache', '--target', 'desktop,narrow'],
    });
    expect(
      parseE2EArgs(['live', '--target', 'desktop', 'tests/e2e/live/core-reading-flow.e2e.ts']),
    ).toEqual({
      mode: 'live',
      list: false,
      archive: false,
      forwarded: ['--target', 'desktop', 'tests/e2e/live/core-reading-flow.e2e.ts'],
    });
  });

  test('forwards supported native e2e flags, switches, archive mode, and scoped test paths', () => {
    expect(
      parseE2EArgs([
        'deterministic',
        '--variant',
        'i18n',
        '--target',
        'desktop,narrow,webkit',
        '--workers',
        '4',
        '--trace',
        'on',
        '--cache-dir',
        '~/.cache/sionrbot-blog/e2e',
        '--changed-since',
        'origin/main',
        '--timings',
        '.e2e/timings.json',
        '--strict-cache',
        '--fully-parallel',
        '--step',
        '--last-failed',
        '--archive',
        '--list',
        'tests/e2e/deterministic/i18n/navigation.e2e.ts:12',
      ]),
    ).toEqual({
      mode: 'deterministic',
      variant: 'i18n',
      list: true,
      archive: true,
      forwarded: [
        '--target',
        'desktop,narrow,webkit',
        '--workers',
        '4',
        '--trace',
        'on',
        '--cache-dir',
        '~/.cache/sionrbot-blog/e2e',
        '--changed-since',
        'origin/main',
        '--timings',
        '.e2e/timings.json',
        '--strict-cache',
        '--fully-parallel',
        '--step',
        '--last-failed',
        'tests/e2e/deterministic/i18n/navigation.e2e.ts:12',
      ],
    });
  });

  test('rejects invalid modes, disallowed variant/target pairs, unknown flags, and traversal paths', () => {
    expect(() => parseE2EArgs(['unknown'])).toThrow(/Expected deterministic, ai or live/);
    expect(() => parseE2EArgs(['visual'])).toThrow(/Expected deterministic, ai or live/);
    expect(() => parseE2EArgs(['live', '--variant', 'default'])).toThrow(
      /does not support --variant/,
    );
    expect(() => parseE2EArgs(['ai', '--variant', 'i18n'])).toThrow(/deterministic-only/);
    expect(() => parseE2EArgs(['deterministic', '--variant', 'production-path'])).toThrow(
      /Unknown variant/,
    );
    expect(() => parseE2EArgs(['deterministic', '--variant', 'bogus'])).toThrow(/Unknown variant/);
    expect(() => parseE2EArgs(['deterministic', '--workers'])).toThrow(/Missing value/);
    expect(() => parseE2EArgs(['deterministic', '--cache-dir'])).toThrow(/Missing value/);
    expect(() => parseE2EArgs(['deterministic', '--changed-since'])).toThrow(/Missing value/);
    expect(() => parseE2EArgs(['deterministic', '--timings'])).toThrow(/Missing value/);
    expect(() => parseE2EArgs(['deterministic', '--cache-dir', '--strict-cache'])).toThrow(
      /Missing value/,
    );
    expect(() => parseE2EArgs(['deterministic', '--workers', '--last-failed'])).toThrow(
      /Missing value/,
    );
    expect(() => parseE2EArgs(['deterministic', '--unknown-flag'])).toThrow(/Unsupported argument/);
    expect(() => parseE2EArgs(['deterministic', 'tests/e2e/../unit/posts.e2e.ts'])).toThrow(
      /Unsupported argument/,
    );
  });
});

describe('validateE2EManifest', () => {
  test('accepts valid manifests across deterministic and ai variants', () => {
    expect(validateE2EManifest(validManifest())).toMatchObject({
      mode: 'deterministic',
      variant: 'default',
    });
    expect(validateE2EManifest(validManifest({ mode: 'ai', variant: 'rendering' }))).toMatchObject({
      mode: 'ai',
      variant: 'rendering',
    });
  });

  test('rejects malformed or out-of-bounds manifest fields', () => {
    expect(() => validateE2EManifest(null)).toThrow(/Invalid E2E manifest/);
    expect(() => validateE2EManifest(validManifest({ port: 80 }))).toThrow(/Invalid E2E manifest/);
    expect(() => validateE2EManifest(validManifest({ port: 70000 }))).toThrow(
      /Invalid E2E manifest/,
    );
    expect(() => validateE2EManifest(validManifest({ mode: 'ai', variant: 'i18n' }))).toThrow(
      /Invalid E2E manifest/,
    );
    expect(() =>
      validateE2EManifest(
        validManifest({ variant: 'production-path' as unknown as E2EManifest['variant'] }),
      ),
    ).toThrow(/Invalid E2E manifest/);
    expect(() => validateE2EManifest(validManifest({ siteUrl: 'ftp://example.com/' }))).toThrow(
      /Invalid E2E manifest/,
    );
    expect(() => validateE2EManifest(validManifest({ sourceSha: 'not-a-sha' }))).toThrow(
      /Invalid E2E manifest/,
    );
    expect(() =>
      validateE2EManifest(validManifest({ dist: join(projectRoot, 'other-dist') })),
    ).toThrow(/Invalid E2E manifest/);
    expect(() =>
      validateE2EManifest(validManifest({ reportDir: join(projectRoot, '.e2e', 'escaped') })),
    ).toThrow(/Invalid E2E manifest/);
    expect(() =>
      validateE2EManifest(
        validManifest({ reportDir: join(projectRoot, '.e2e', 'runs', '..', 'escaped') }),
      ),
    ).toThrow(/Invalid E2E manifest/);
    expect(() =>
      validateE2EManifest(validManifest({ testsGlob: 'tests/e2e/deterministic/i18n/**/*.e2e.ts' })),
    ).toThrow(/Invalid E2E manifest/);
  });
});

describe('configureFormsConfig', () => {
  test('injects fake endpoints into the live src/config.ts without touching nav actions', () => {
    const liveConfig = readFileSync(join(projectRoot, 'src/config.ts'), 'utf8');
    const configured = configureFormsConfig(liveConfig);
    expect(configured).toContain(`action: '${contactAction}'`);
    expect(configured).toContain(`action: '${newsletterAction}'`);
    expect(configured).toContain("action: 'search'");
  });

  test('replaces non-empty contact and newsletter actions cleanly', () => {
    const populated = `
export const nav = () => ({ header: [{ label: 'Search', action: 'search' }] });
export const forms = {
  contact: {
    action: "https://contact.example.com/",
  },
  newsletter: {
    action: "https://buttondown.example/api/emails/embed-subscribe/blog",
  },
};
`;
    const configured = configureFormsConfig(populated);
    expect(configured).toContain(`action: '${contactAction}'`);
    expect(configured).toContain(`action: '${newsletterAction}'`);
    expect(configured).toContain("action: 'search'");

    const cleared = configureFormsConfig(populated, { contactAction: '', newsletterAction: '' });
    expect(cleared).toMatch(/contact:\s*\{\s*action:\s*''/);
    expect(cleared).toMatch(/newsletter:\s*\{\s*action:\s*''/);
    expect(cleared).toContain("action: 'search'");
  });

  test('fails loudly when required form config anchors are missing', () => {
    expect(() => configureFormsConfig('export const forms = {};')).toThrow(
      /Expected exactly one contact\.action anchor/,
    );
  });
});

describe('E2E replay cache configuration', () => {
  test('uses a stable projectId and default-mode file cache across direct and manifest configs', () => {
    expect(e2eDefaultConfig.projectId).toBe(e2eProjectId);
    expect(e2eDefaultConfig.cache).toEqual({ dir: e2eCacheDir });

    const dir = mkdtempSync(join(tmpdir(), 'e2e-manifest-'));
    try {
      const manifestPath = join(dir, 'manifest.json');
      writeFileSync(manifestPath, JSON.stringify(validManifest()));
      vi.stubEnv('E2E_RUN_MANIFEST', manifestPath);
      const config = e2eConfiguration();
      expect(config.projectId).toBe(e2eProjectId);
      // Leave mode and strict unset so local runs stay read-write and CI uses read-only + --strict-cache.
      expect(config.cache).toEqual({ dir: e2eCacheDir });
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('ignores ephemeral .e2e artifacts while keeping .e2e/cache committable', () => {
    const ignored = spawnSync(
      'git',
      ['check-ignore', '.e2e/runs/latest/report.json', '.e2e/logs/dev.log', '.e2e/report.json'],
      { cwd: projectRoot, encoding: 'utf8' },
    );
    expect(ignored.status, ignored.stderr).toBe(0);
    expect(ignored.stdout.trim().split('\n')).toEqual([
      '.e2e/runs/latest/report.json',
      '.e2e/logs/dev.log',
      '.e2e/report.json',
    ]);

    const committable = spawnSync(
      'git',
      ['check-ignore', '.e2e/cache/', '.e2e/cache/sample-entry.json'],
      { cwd: projectRoot, encoding: 'utf8' },
    );
    expect(committable.status).toBe(1);
    expect(committable.stdout.trim()).toBe('');
  });
});

describe('E2E direct configs, parallelism, and test filters', () => {
  test('unified e2e config exposes desktop and narrow targets, live tests, preview server, and default/explore agents without requiring a manifest', () => {
    expect(e2eDefaultConfig.tests).toBe('tests/e2e/live/**/*.e2e.ts');
    expect(e2eDefaultConfig.targets.map((target) => target.name)).toEqual(['desktop', 'narrow']);
    expect(e2eDefaultConfig.fullyParallel).toBe(true);
    expect(e2eDefaultConfig.workers).toBe(deterministicWorkers());
    expect(e2eDefaultConfig.filters?.map((filter) => filter.name)).toEqual(['areas', 'decision']);
    expect(e2eDefaultConfig.targets[0]?.app?.command).toMatchObject({
      executable: 'vp',
      args: ['run', 'preview', '--host', '127.0.0.1', '--port', '{port}'],
      reuseExisting: true,
      log: '.e2e/logs/preview.log',
    });
    expect(e2eDefaultConfig.targets[0]?.app?.identity).toBe('sionrbot-e2e:live');
    expect(e2eDefaultConfig.targets[0]?.app?.url).toBe(e2eDefaultConfig.targets[1]?.app?.url);
    expect(e2eDefaultConfig.agents?.default).toBeDefined();
    expect(e2eDefaultConfig.agents?.explore?.maxSteps).toBe(40);
  });

  test('directE2EConfig omits app.command when APP_URL is set and assertBuiltDist requires dist/index.html locally', () => {
    vi.stubEnv('APP_URL', 'https://preview-abc.sionrbot-blog.workers.dev/');
    try {
      const remote = directE2EConfig();
      expect(remote.targets[0]?.app?.url).toBe('https://preview-abc.sionrbot-blog.workers.dev/');
      expect(remote.targets[0]?.app?.command).toBeUndefined();
      expect(remote.targets[1]?.app?.command).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }

    const dir = mkdtempSync(join(tmpdir(), 'e2e-dist-check-'));
    try {
      expect(() => assertBuiltDist(dir)).toThrow(/vp run build.*APP_URL/);
      mkdirSync(join(dir, 'dist'), { recursive: true });
      writeFileSync(join(dir, 'dist', 'index.html'), '<!doctype html><html></html>');
      expect(assertBuiltDist(dir)).toBe(join(dir, 'dist', 'index.html'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('manifest config enables full parallelism for deterministic runs, concurrent AI targets, and markdown reports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'e2e-manifest-parallel-'));
    try {
      const detPath = join(dir, 'det.json');
      writeFileSync(detPath, JSON.stringify(validManifest()));
      vi.stubEnv('E2E_RUN_MANIFEST', detPath);
      const det = e2eConfiguration();
      expect(det.fullyParallel).toBe(true);
      expect(det.workers).toBe(deterministicWorkers());
      expect(det.reporters).toEqual(['list', 'junit', 'markdown']);
      expect(det.filters?.map((filter) => filter.name)).toEqual(['areas', 'decision']);

      const aiPath = join(dir, 'ai.json');
      writeFileSync(aiPath, JSON.stringify(validManifest({ mode: 'ai', variant: 'rendering' })));
      vi.stubEnv('E2E_RUN_MANIFEST', aiPath);
      const ai = e2eConfiguration();
      expect(ai.fullyParallel).toBe(false);
      expect(ai.workers).toBe(2);
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('areasFilter scopes search changes, keeps unmapped changes open, and tracks direct snapshot edits', async () => {
    const candidates = [
      {
        id: 'search::finds',
        file: 'tests/e2e/deterministic/default/search.e2e.ts',
        titlePath: ['finds'],
        tags: [],
      },
      {
        id: 'theme::toggles',
        file: 'tests/e2e/deterministic/default/theme.e2e.ts',
        titlePath: ['toggles'],
        tags: [],
      },
      {
        id: 'visual::light',
        file: 'tests/e2e/deterministic/rendering/visual.e2e.ts',
        titlePath: ['rendering visual baselines', 'light'],
        tags: ['visual'],
      },
    ];
    const makeContext = (files: readonly string[]) => ({
      projectRoot,
      changes: { base: 'a'.repeat(40), root: projectRoot, files },
      signal: AbortSignal.timeout(5_000),
      log: () => {},
      redact: (text: string) => text,
    });

    const searchOnly = await areasFilter.filter(candidates, makeContext(['src/scripts/search.ts']));
    expect(searchOnly.relevance).toEqual({ 'search::finds': 1 });
    expect(Object.keys(searchOnly.exclude)).toEqual(['theme::toggles', 'visual::light']);

    const snapshotOnly = await areasFilter.filter(
      candidates,
      makeContext(['tests/e2e/deterministic/rendering/visual.e2e.ts-snapshots/specimen-light.png']),
    );
    expect(snapshotOnly.relevance).toEqual({ 'visual::light': 1 });
    expect(Object.keys(snapshotOnly.exclude)).toEqual(['search::finds', 'theme::toggles']);

    const docsOnly = await areasFilter.filter(
      candidates,
      makeContext(['README.md', 'tests/unit/posts.test.ts']),
    );
    expect(Object.keys(docsOnly.exclude)).toEqual([
      'search::finds',
      'theme::toggles',
      'visual::light',
    ]);

    const globalCss = await areasFilter.filter(
      candidates,
      makeContext(['src/styles/global.css', 'src/scripts/search.ts']),
    );
    expect(globalCss.exclude).toEqual({});
    expect(globalCss.relevance).toEqual({ 'search::finds': 1 });
    expect(globalCss.note).toContain('src/styles/global.css');
  });

  test('prDecisionFilter fails open without GOOGLE_GENERATIVE_AI_API_KEY and short-circuits empty candidate sets', async () => {
    const context = {
      projectRoot,
      changes: { base: 'a'.repeat(40), root: projectRoot, files: ['src/styles/global.css'] },
      signal: AbortSignal.timeout(5_000),
      log: () => {},
      redact: (text: string) => text,
    };
    expect(await prDecisionFilter.filter([], context)).toEqual({ exclude: {} });

    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', '');
    try {
      const result = await prDecisionFilter.filter(
        [
          {
            id: 'theme::toggles',
            file: 'tests/e2e/deterministic/default/theme.e2e.ts',
            titlePath: ['toggles'],
            tags: [],
          },
        ],
        context,
      );
      expect(result.exclude).toEqual({});
      expect(result.note).toContain('GOOGLE_GENERATIVE_AI_API_KEY');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

function listDeterministicSpecs(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listDeterministicSpecs(full));
    else if (entry.isFile() && entry.name.endsWith('.e2e.ts')) files.push(full);
  }
  return files.toSorted();
}

describe('deterministic target tag routing and spec guardrails', () => {
  test('planTargetRuns attaches target exclude tags without splitting single-target runs', () => {
    expect(planTargetRuns('deterministic', ['--target', 'desktop', '--strict-cache'])).toEqual([
      {
        key: 'desktop',
        targets: ['desktop'],
        excludeTags: targetExcludeTags.desktop,
        args: ['--strict-cache', '--target', 'desktop', '--exclude-tag', 'narrow-only'],
      },
    ]);
    expect(planTargetRuns('deterministic', ['--target', 'narrow'])).toEqual([
      {
        key: 'narrow',
        targets: ['narrow'],
        excludeTags: targetExcludeTags.narrow,
        args: ['--target', 'narrow', '--exclude-tag', 'desktop-only,desktop-or-webkit'],
      },
    ]);
    expect(planTargetRuns('deterministic', ['--target', 'webkit'])).toEqual([
      {
        key: 'webkit',
        targets: ['webkit'],
        excludeTags: targetExcludeTags.webkit,
        args: ['--target', 'webkit', '--exclude-tag', 'desktop-only'],
      },
    ]);
  });

  test('planTargetRuns splits multi-target deterministic runs with auto --pass-with-no-tests except in list or ai modes', () => {
    expect(
      planTargetRuns('deterministic', ['--target', 'desktop,narrow', '--retries', '0']),
    ).toEqual([
      {
        key: 'desktop',
        targets: ['desktop'],
        excludeTags: targetExcludeTags.desktop,
        args: [
          '--retries',
          '0',
          '--target',
          'desktop',
          '--exclude-tag',
          'narrow-only',
          '--pass-with-no-tests',
        ],
      },
      {
        key: 'narrow',
        targets: ['narrow'],
        excludeTags: targetExcludeTags.narrow,
        args: [
          '--retries',
          '0',
          '--target',
          'narrow',
          '--exclude-tag',
          'desktop-only,desktop-or-webkit',
          '--pass-with-no-tests',
        ],
      },
    ]);

    const listPlan = planTargetRuns('deterministic', ['--target', 'desktop,narrow'], {
      list: true,
    });
    expect(listPlan.every((run) => !run.args.includes('--pass-with-no-tests'))).toBe(true);

    expect(planTargetRuns('ai', ['--target', 'desktop,narrow'])).toEqual([
      {
        key: 'all',
        targets: [],
        excludeTags: [],
        args: ['--target', 'desktop,narrow'],
      },
    ]);

    expect(planTargetRuns('live', ['--target', 'desktop,narrow', '--retries', '1'])).toEqual([
      {
        key: 'all',
        targets: [],
        excludeTags: [],
        args: ['--target', 'desktop,narrow', '--retries', '1'],
      },
    ]);
  });

  test('detectVariantRoutingTags and activeRoutingTags keep zero-tag variants in one shared-preview pass while auto-splitting tagged variants', () => {
    expect([...detectVariantRoutingTags('default')].toSorted()).toEqual([
      'desktop-only',
      'desktop-or-webkit',
      'narrow-only',
    ]);
    for (const variant of ['i18n', 'configured-forms', 'rendering'] as const) {
      expect([...detectVariantRoutingTags(variant)]).toEqual([]);
    }

    expect(
      planTargetRuns('deterministic', ['--target', 'desktop,narrow,webkit', '--strict-cache'], {
        activeRoutingTags: new Set(),
      }),
    ).toEqual([
      {
        key: 'desktop-narrow-webkit',
        targets: ['desktop', 'narrow', 'webkit'],
        excludeTags: [],
        args: ['--strict-cache', '--target', 'desktop,narrow,webkit'],
      },
    ]);

    // If a variant only uses desktop-only, narrow and webkit share the same exclusion and group together.
    expect(
      planTargetRuns('deterministic', ['--target', 'desktop,narrow,webkit'], {
        activeRoutingTags: new Set(['desktop-only']),
      }),
    ).toEqual([
      {
        key: 'desktop',
        targets: ['desktop'],
        excludeTags: [],
        args: ['--target', 'desktop', '--pass-with-no-tests'],
      },
      {
        key: 'narrow-webkit',
        targets: ['narrow', 'webkit'],
        excludeTags: ['desktop-only'],
        args: [
          '--target',
          'narrow,webkit',
          '--exclude-tag',
          'desktop-only',
          '--pass-with-no-tests',
        ],
      },
    ]);
  });

  test('forwards --shard through parseE2EArgs and planTargetRuns for single-target webkit shards', () => {
    const parsed = parseE2EArgs([
      'deterministic',
      '--variant',
      'default',
      '--target',
      'webkit',
      '--shard',
      '1/2',
      '--strict-cache',
    ]);
    expect(parsed.forwarded).toEqual(['--target', 'webkit', '--shard', '1/2', '--strict-cache']);
    expect(planTargetRuns('deterministic', parsed.forwarded)).toEqual([
      {
        key: 'webkit',
        targets: ['webkit'],
        excludeTags: targetExcludeTags.webkit,
        args: [
          '--shard',
          '1/2',
          '--strict-cache',
          '--target',
          'webkit',
          '--exclude-tag',
          'desktop-only',
        ],
      },
    ]);
  });

  test('every deterministic E2E spec declares a top-level describe and avoids sniffing or raw fetch', () => {
    const specs = listDeterministicSpecs(join(projectRoot, 'tests/e2e/deterministic'));
    expect(specs.length).toBeGreaterThanOrEqual(11);
    const knownRouting = new Set<string>(e2eRoutingTags);

    for (const file of specs) {
      const rel = relative(projectRoot, file);
      const source = readFileSync(file, 'utf8');
      expect(source, `${rel} must wrap tests in a top-level describe`).toMatch(/^describe\(/m);
      expect(source, `${rel} must not use legacy SEARCH_TEST_BASE`).not.toContain(
        'SEARCH_TEST_BASE',
      );
      expect(source, `${rel} must not sniff viewportWidth`).not.toMatch(/\bviewportWidth\s*\(/);
      expect(source, `${rel} must not sniff navigator.userAgent`).not.toContain(
        'navigator.userAgent',
      );
      expect(source, `${rel} must use the request fixture instead of raw fetch`).not.toMatch(
        /(?<!\.)\bfetch\s*\(/,
      );

      for (const [, tag] of source.matchAll(/['"]([\w-]+-only|desktop-or-webkit)['"]/g)) {
        expect(knownRouting.has(tag!), `${rel} uses unknown routing tag: ${tag}`).toBe(true);
      }
    }
  });
});

describe('preview browser check and Lighthouse CI helpers', () => {
  test('resolvePreviewUrl reads positional arg, APP_URL, or PREVIEW_URL and normalizes trailing slash', () => {
    expect(resolvePreviewUrl(['https://preview.sionrbot.workers.dev'], {}).href).toBe(
      'https://preview.sionrbot.workers.dev/',
    );
    expect(resolvePreviewUrl(['--', 'https://preview.sionrbot.workers.dev/'], {}).href).toBe(
      'https://preview.sionrbot.workers.dev/',
    );
    expect(resolvePreviewUrl([], { APP_URL: 'https://app.sionrbot.workers.dev' }).href).toBe(
      'https://app.sionrbot.workers.dev/',
    );
    expect(
      resolvePreviewUrl([], { PREVIEW_URL: 'https://fallback.sionrbot.workers.dev' }).href,
    ).toBe('https://fallback.sionrbot.workers.dev/');
    expect(() => resolvePreviewUrl([], {})).toThrow(/Missing preview URL/);
    expect(() => resolvePreviewUrl(['https://preview.sionrbot.workers.dev/?x=1'], {})).toThrow(
      /without credentials, query, or fragment/,
    );
  });

  test('buildLighthousePasses builds sequential mobile and desktop lhci autorun passes and runLighthouse requires dist', () => {
    expect(buildLighthousePasses({ chromePath: '/usr/bin/chromium', ci: true })).toEqual([
      {
        name: 'mobile',
        args: [
          'exec',
          'lhci',
          'autorun',
          '--config=lighthouserc.cjs',
          '--upload.outputDir=.lighthouseci/mobile',
          '--collect.chromePath=/usr/bin/chromium',
          '--collect.settings.chromeFlags=--no-sandbox',
        ],
      },
      {
        name: 'desktop',
        args: [
          'exec',
          'lhci',
          'autorun',
          '--config=lighthouserc.cjs',
          '--collect.settings.preset=desktop',
          '--upload.outputDir=.lighthouseci/desktop',
          '--collect.chromePath=/usr/bin/chromium',
          '--collect.settings.chromeFlags=--no-sandbox',
        ],
      },
    ]);

    const dir = mkdtempSync(join(tmpdir(), 'lhci-dist-check-'));
    try {
      expect(() => runLighthouse(dir, {})).toThrow(/vp run build/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('parseLighthouseArgs, buildLighthousePasses, and lighthouserc.cjs support preset and shard partitioning', () => {
    expect(parseLighthouseArgs([])).toEqual({ preset: undefined, shard: undefined });
    expect(parseLighthouseArgs(['--', '--preset', 'mobile', '--shard=1/2'])).toEqual({
      preset: 'mobile',
      shard: { index: 1, total: 2 },
    });
    expect(parseLighthouseArgs(['--preset=desktop', '--shard', '2/2'])).toEqual({
      preset: 'desktop',
      shard: { index: 2, total: 2 },
    });
    expect(parseLighthouseArgs(['--preset', 'all'])).toEqual({
      preset: undefined,
      shard: undefined,
    });
    expect(() => parseLighthouseArgs(['--preset', 'tablet'])).toThrow(/Invalid --preset/);
    expect(() => parseLighthouseShard('0/2')).toThrow(/Invalid --shard/);
    expect(() => parseLighthouseShard('3/2')).toThrow(/shard index must be <= total/);
    expect(() => parseLighthouseArgs(['--unknown'])).toThrow(/Unsupported argument/);

    expect(
      buildLighthousePasses({
        chromePath: '/usr/bin/chromium',
        ci: true,
        preset: 'desktop',
        shard: { index: 2, total: 2 },
      }),
    ).toEqual([
      {
        name: 'desktop',
        args: [
          'exec',
          'lhci',
          'autorun',
          '--config=lighthouserc.cjs',
          '--collect.settings.preset=desktop',
          '--upload.outputDir=.lighthouseci/desktop-shard-2-of-2',
          '--collect.chromePath=/usr/bin/chromium',
          '--collect.settings.chromeFlags=--no-sandbox',
        ],
      },
    ]);

    const dir = mkdtempSync(join(tmpdir(), 'lhci-shard-check-'));
    try {
      for (const route of ['', 'articles/typography-sampler', 'about', 'zh', 'zh/contact']) {
        mkdirSync(join(dir, 'dist', route), { recursive: true });
        writeFileSync(join(dir, 'dist', route, 'index.html'), '<html></html>');
      }
      const configPath = join(projectRoot, 'lighthouserc.cjs');
      const loadUrls = (shard?: string) => {
        const res = spawnSync(
          process.execPath,
          [
            '-e',
            'console.log(JSON.stringify(require(process.argv[1]).ci.collect.url))',
            configPath,
          ],
          {
            cwd: dir,
            env: shard ? { ...process.env, LHCI_SHARD: shard } : { ...process.env, LHCI_SHARD: '' },
            encoding: 'utf8',
          },
        );
        expect(res.status, res.stderr).toBe(0);
        return JSON.parse(res.stdout.trim()) as string[];
      };

      const shard1 = loadUrls('1/2');
      const shard2 = loadUrls('2/2');
      expect(shard1).toEqual([
        'http://localhost/',
        'http://localhost/about/',
        'http://localhost/zh/contact/',
      ]);
      expect(shard2).toEqual([
        'http://localhost/articles/typography-sampler/',
        'http://localhost/zh/',
      ]);
      expect([...shard1, ...shard2].sort()).toEqual(loadUrls().sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
