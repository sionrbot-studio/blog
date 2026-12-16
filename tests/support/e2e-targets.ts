import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';
import { projectRoot } from './build-fixture.ts';
import { e2eFilters } from './e2e-filters.ts';

export const e2eProjectId = 'sionrbot-blog';
export const e2eCacheDir = '.e2e/cache';

export type E2ETargetName = 'desktop' | 'narrow' | 'webkit';
export const e2eRoutingTags = ['desktop-only', 'narrow-only', 'desktop-or-webkit'] as const;
export type E2ERoutingTag = (typeof e2eRoutingTags)[number];

/** Canonical target-to-tag exclusion rules so viewport/engine routing never relies on runtime sniffing. */
export const targetExcludeTags: Record<E2ETargetName, readonly E2ERoutingTag[]> = {
  desktop: ['narrow-only'],
  narrow: ['desktop-only', 'desktop-or-webkit'],
  webkit: ['desktop-only'],
};

export function deterministicWorkers(): number {
  return Math.max(2, Math.min(4, availableParallelism()));
}

function configuredSiteUrl(): string {
  const source = readFileSync(join(projectRoot, 'src/config.ts'), 'utf8');
  const match = /\burl:\s*['"]([^'"]+)['"]/.exec(source);
  if (!match?.[1]) throw new Error('Expected site.url in src/config.ts');
  return match[1];
}

/** Fail loudly before running local live checks against a missing build output. */
export function assertBuiltDist(root: string = projectRoot): string {
  const indexHtml = join(root, 'dist', 'index.html');
  if (!existsSync(indexHtml)) {
    throw new Error(
      `Missing built site at ${indexHtml}. Run "vp run build" first, or set APP_URL to test a deployed preview URL.`,
    );
  }
  return indexHtml;
}

/** Direct CLI, MCP, doctor, live, and explore config when no isolated fixture manifest is active. */
export function directE2EConfig(
  overrides: {
    readonly tests?: string;
    readonly workers?: number;
    readonly fullyParallel?: boolean;
    readonly requireDist?: boolean;
  } = {},
): E2EConfig {
  const rawAppUrl = process.env.APP_URL?.trim();
  if (overrides.requireDist && !rawAppUrl) {
    assertBuiltDist();
  }
  // Share one preview server across desktop and narrow targets when running locally;
  // when APP_URL is provided (e.g. Cloudflare Preview URL), drive it directly without spawning a server.
  const deployment = new URL(process.env.SITE_URL ?? configuredSiteUrl());
  const url = new URL(rawAppUrl || `http://127.0.0.1:4321${deployment.pathname}`);
  const app = {
    url: url.href,
    ...(rawAppUrl
      ? {}
      : {
          command: {
            executable: 'vp',
            args: ['run', 'preview', '--host', url.hostname, '--port', '{port}'],
            inheritEnv: ['SITE_URL'],
            ...(url.port === '0' ? {} : { reuseExisting: true }),
            log: '.e2e/logs/preview.log',
          },
        }),
    identity: 'sionrbot-e2e:live',
    environment: 'test' as const,
  };
  return {
    projectId: e2eProjectId,
    tests: overrides.tests ?? 'tests/e2e/live/**/*.e2e.ts',
    targets: [
      {
        name: 'desktop',
        engine: web({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' }),
        app,
      },
      {
        name: 'narrow',
        engine: web({ viewport: { width: 360, height: 800 }, colorScheme: 'light' }),
        app,
      },
    ],
    workers: overrides.workers ?? deterministicWorkers(),
    fullyParallel: overrides.fullyParallel ?? true,
    retries: 0,
    cache: { dir: e2eCacheDir },
    filters: e2eFilters(),
    reporters: ['list', 'markdown'],
  };
}

export interface E2EManifest {
  mode: 'deterministic' | 'ai';
  variant: 'default' | 'rendering' | 'configured-forms' | 'i18n';
  siteUrl: string;
  sourceSha: string;
  sourceDirty: boolean;
  root: string;
  port: number;
  dist: string;
  testsGlob: string;
  reportDir: string;
}

export function validateE2EManifest(input: unknown): E2EManifest {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Invalid E2E manifest');
  }
  const manifest = input as Partial<E2EManifest>;
  const { mode, variant, root, dist, reportDir, testsGlob, port, siteUrl, sourceSha, sourceDirty } =
    manifest;
  if (
    !Number.isInteger(port) ||
    port! < 1024 ||
    port! > 65535 ||
    (mode !== 'deterministic' && mode !== 'ai') ||
    (variant !== 'default' &&
      variant !== 'rendering' &&
      variant !== 'configured-forms' &&
      variant !== 'i18n') ||
    (mode === 'ai' && variant !== 'rendering') ||
    typeof siteUrl !== 'string' ||
    !/^https?:\/\//.test(siteUrl) ||
    typeof sourceSha !== 'string' ||
    !/^[0-9a-f]{40}$/.test(sourceSha) ||
    typeof sourceDirty !== 'boolean' ||
    typeof root !== 'string' ||
    !isAbsolute(root) ||
    dist !== join(root, 'dist') ||
    typeof reportDir !== 'string' ||
    !isAbsolute(reportDir) ||
    !resolve(reportDir).startsWith(join(projectRoot, '.e2e', 'runs') + '/') ||
    testsGlob !== `tests/e2e/${mode}/${variant}/**/*.e2e.ts`
  )
    throw new Error('Invalid E2E manifest');
  new URL(siteUrl);
  return manifest as E2EManifest;
}

export function e2eConfiguration(): E2EConfig {
  const path = process.env.E2E_RUN_MANIFEST;
  if (!path || !isAbsolute(path)) {
    throw new Error('Use vp run test:e2e (or test:e2e:ai) to prepare E2E_RUN_MANIFEST.');
  }
  const manifest = validateE2EManifest(JSON.parse(readFileSync(path, 'utf8')));
  const { mode, variant, root, reportDir, testsGlob, port, siteUrl } = manifest;
  const deployment = new URL(siteUrl);
  const require = createRequire(import.meta.url);
  const astroCli = join(dirname(require.resolve('astro/package.json')), 'bin/astro.mjs');
  const app = {
    url: `http://127.0.0.1:${port}${deployment.pathname}`,
    command: {
      executable: process.execPath,
      args: [
        astroCli,
        'preview',
        '--host',
        '127.0.0.1',
        '--port',
        '{port}',
        '--config',
        'fixture.config.mjs',
      ],
      cwd: root,
      env: { ASTRO_TELEMETRY_DISABLED: '1', SITE_URL: siteUrl },
      log: relative(projectRoot, join(reportDir, 'preview.log')),
    },
    identity: `sionrbot-e2e:${variant}`,
    environment: 'test' as const,
  };
  return {
    projectId: e2eProjectId,
    tests: testsGlob,
    targets: [
      {
        name: 'desktop',
        engine: web({
          viewport: { width: 1280, height: 800 },
          colorScheme: 'light',
          ...(variant === 'i18n' ? { locale: 'zh-CN' } : {}),
        }),
        app,
      },
      {
        name: 'narrow',
        engine: web({
          viewport: { width: 360, height: 800 },
          colorScheme: 'light',
          ...(variant === 'i18n' ? { locale: 'zh-CN' } : {}),
        }),
        app,
      },
      {
        name: 'webkit',
        engine: web({
          browser: 'webkit',
          viewport: { width: 360, height: 800 },
          colorScheme: 'light',
          ...(variant === 'i18n' ? { locale: 'zh-CN' } : {}),
        }),
        app,
      },
    ],
    // Static preview serves read-only dist; deterministic tests parallelize across contexts,
    // and AI visual checks run desktop and narrow targets concurrently.
    workers: mode === 'deterministic' ? deterministicWorkers() : 2,
    fullyParallel: mode === 'deterministic',
    retries: 0,
    timeout: 120_000,
    actionTimeout: 10_000,
    // Keep cache.mode unset so local runs stay read-write and CI demotes to read-only.
    cache: { dir: e2eCacheDir },
    filters: e2eFilters(),
    reporters: ['list', 'junit', 'markdown'],
    output: relative(projectRoot, reportDir),
    trace: 'retain-on-failure',
  };
}
