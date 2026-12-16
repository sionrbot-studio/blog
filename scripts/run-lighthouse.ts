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

export interface LighthousePass {
  readonly name: 'mobile' | 'desktop';
  readonly args: string[];
}

export function buildLighthousePasses(options: {
  readonly chromePath?: string;
  readonly ci?: boolean;
}): readonly LighthousePass[] {
  const shared = [
    ...(options.chromePath ? [`--collect.chromePath=${options.chromePath}`] : []),
    ...(options.ci ? ['--collect.settings.chromeFlags=--no-sandbox'] : []),
  ];
  return [
    {
      name: 'mobile',
      args: [
        'exec',
        'lhci',
        'autorun',
        '--config=lighthouserc.cjs',
        '--upload.outputDir=.lighthouseci/mobile',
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
        '--upload.outputDir=.lighthouseci/desktop',
        ...shared,
      ],
    },
  ];
}

export function runLighthouse(
  root: string = projectRoot,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const distIndex = join(root, 'dist', 'index.html');
  if (!existsSync(distIndex)) {
    throw new Error(
      `Missing built site at ${distIndex}. Run "vp run build" before running Lighthouse CI.`,
    );
  }
  const chromePath = detectChromePath(env);
  const ci = env.CI === 'true';
  const passes = buildLighthousePasses({ chromePath, ci });
  const childEnv = chromePath ? { ...env, CHROME_PATH: chromePath } : env;

  if (chromePath) {
    console.log(`Lighthouse CI browser: ${chromePath}`);
  }

  const failedPasses: string[] = [];
  for (const pass of passes) {
    console.log(`\n=== Lighthouse CI (${pass.name}) ===`);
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
    runLighthouse();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
