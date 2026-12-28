import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

const SYSTEM_CHROME_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
] as const;

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function playwrightChromiumPath(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const webRequire = createRequire(require.resolve('@e2e-dev/web'));
    const playwright = webRequire('playwright-core') as {
      chromium?: { executablePath(): string };
    };
    const candidate = playwright.chromium?.executablePath();
    if (candidate && isExecutable(candidate)) return candidate;
  } catch {
    // Fall back to system Chrome paths when Playwright Chromium is unavailable.
  }
  return undefined;
}

export function detectChromePath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const configured = env.CHROME_PATH?.trim();
  if (configured) {
    if (!isExecutable(configured)) {
      throw new Error(`CHROME_PATH is not an executable binary: ${configured}`);
    }
    return configured;
  }
  const fromPlaywright = playwrightChromiumPath();
  if (fromPlaywright) return fromPlaywright;
  for (const candidate of SYSTEM_CHROME_CANDIDATES) {
    if (isExecutable(candidate)) return candidate;
  }
  return undefined;
}

export type LighthousePreset = 'mobile' | 'desktop';

export interface LighthouseShard {
  readonly index: number;
  readonly total: number;
}

export interface ParsedLighthouseArgs {
  readonly preset?: LighthousePreset;
  readonly shard?: LighthouseShard;
}

export function parseLighthouseShard(raw: string): LighthouseShard {
  const trimmed = raw.trim();
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid --shard value "${raw}"; expected <index>/<total> (e.g. 1/2)`);
  }
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index > total) {
    throw new Error(`Invalid --shard value "${raw}"; shard index must be <= total`);
  }
  return { index, total };
}

export function parseLighthouseArgs(argv: readonly string[]): ParsedLighthouseArgs {
  let preset: LighthousePreset | undefined;
  let shard: LighthouseShard | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--') continue;

    let flag = arg;
    let inlineValue: string | undefined;
    const eqIndex = arg.indexOf('=');
    if (arg.startsWith('--') && eqIndex !== -1) {
      flag = arg.slice(0, eqIndex);
      inlineValue = arg.slice(eqIndex + 1);
    }

    const nextValue = (): string => {
      if (inlineValue !== undefined) {
        if (!inlineValue) throw new Error(`Missing value for ${flag}`);
        return inlineValue;
      }
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
      return value;
    };

    if (flag === '--preset') {
      const value = nextValue();
      if (value === 'all') {
        preset = undefined;
      } else if (value === 'mobile' || value === 'desktop') {
        preset = value;
      } else {
        throw new Error(`Invalid --preset value "${value}"; expected mobile, desktop, or all`);
      }
    } else if (flag === '--shard') {
      shard = parseLighthouseShard(nextValue());
    } else {
      throw new Error(`Unsupported argument: ${arg}`);
    }
  }

  return { preset, shard };
}

export interface LighthousePass {
  readonly name: LighthousePreset;
  readonly args: string[];
}

export function buildLighthousePasses(options: {
  readonly chromePath?: string;
  readonly ci?: boolean;
  readonly preset?: LighthousePreset;
  readonly shard?: LighthouseShard;
}): readonly LighthousePass[] {
  const shared = [
    ...(options.chromePath ? [`--collect.chromePath=${options.chromePath}`] : []),
    ...(options.ci ? ['--collect.settings.chromeFlags=--no-sandbox'] : []),
  ];
  const shardSuffix = options.shard
    ? `-shard-${options.shard.index}-of-${options.shard.total}`
    : '';
  const allPasses: readonly LighthousePass[] = [
    {
      name: 'mobile',
      args: [
        'exec',
        'lhci',
        'autorun',
        '--config=lighthouserc.cjs',
        `--upload.outputDir=.lighthouseci/mobile${shardSuffix}`,
        ...shared,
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
        `--upload.outputDir=.lighthouseci/desktop${shardSuffix}`,
        ...shared,
      ],
    },
  ];
  return options.preset ? allPasses.filter((pass) => pass.name === options.preset) : allPasses;
}

function resolveShardUrls(root: string, env: NodeJS.ProcessEnv): readonly string[] {
  const configPath = join(root, 'lighthouserc.cjs');
  if (!existsSync(configPath)) throw new Error(`Missing Lighthouse config: ${configPath}`);
  const probe = spawnSync(
    process.execPath,
    [
      '-e',
      'const cfg = require(process.argv[1]); console.log(JSON.stringify(cfg?.ci?.collect?.url ?? null));',
      configPath,
    ],
    {
      cwd: root,
      env,
      encoding: 'utf8',
    },
  );
  if (probe.error) throw probe.error;
  if (probe.status !== 0) {
    throw new Error(`Failed to evaluate lighthouserc.cjs: ${probe.stderr.trim()}`);
  }
  const urls: unknown = JSON.parse(probe.stdout);
  if (
    !Array.isArray(urls) ||
    !urls.every((url) => typeof url === 'string' && URL.canParse(url)) ||
    (!env.LHCI_SHARD && !urls.length)
  ) {
    throw new Error('Expected lighthouserc.cjs ci.collect.url to be an array of valid URLs');
  }
  return urls;
}

export function runLighthouse(
  root: string = projectRoot,
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = [],
): void {
  const distIndex = join(root, 'dist', 'index.html');
  if (!existsSync(distIndex)) {
    throw new Error(
      `Missing built site at ${distIndex}. Run "vp run build" before running Lighthouse CI.`,
    );
  }
  const { preset, shard } = parseLighthouseArgs(argv);
  const childEnv = { ...env };
  if (shard) childEnv.LHCI_SHARD = `${shard.index}/${shard.total}`;
  else delete childEnv.LHCI_SHARD;
  const urls = resolveShardUrls(root, childEnv);
  if (shard) {
    if (urls.length === 0) {
      console.log(
        `Lighthouse CI shard ${shard.index}/${shard.total}: no matching built pages; skipping.`,
      );
      return;
    }
    console.log(
      `Lighthouse CI shard ${shard.index}/${shard.total}: ${urls.length} URL(s) -> ${urls.join(', ')}`,
    );
  }

  const chromePath = detectChromePath(env);
  const ci = env.CI === 'true';
  const passes = buildLighthousePasses({ chromePath, ci, preset, shard });
  if (chromePath) {
    childEnv.CHROME_PATH = chromePath;
    console.log(`Lighthouse CI browser: ${chromePath}`);
  }

  const failedPasses: string[] = [];
  for (const pass of passes) {
    console.log(
      `\n=== Lighthouse CI (${pass.name}${shard ? ` ${shard.index}/${shard.total}` : ''}) ===`,
    );
    const result = spawnSync('vp', pass.args, {
      cwd: root,
      env: childEnv,
      stdio: 'inherit',
    });
    if (result.error) {
      throw new Error(`Failed to start Lighthouse CI (${pass.name}): ${result.error.message}`);
    }
    if (result.status !== 0) {
      failedPasses.push(`${pass.name} (exit ${result.status ?? result.signal ?? 'unknown'})`);
    }
  }

  if (failedPasses.length > 0) {
    throw new Error(`Lighthouse CI failed: ${failedPasses.join(', ')}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runLighthouse(projectRoot, process.env, process.argv.slice(2));
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
