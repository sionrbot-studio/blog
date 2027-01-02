import { execFileSync } from 'node:child_process';
import { accessSync, constants, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { isStableExactSemver } from './update-toolchain.ts';

const EXPECTED_FONT_PATH = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc';

type ImporterDependencies = Record<string, { version?: unknown }>;
type Lockfile = {
  importers?: Record<
    string,
    {
      devDependencies?: ImporterDependencies;
      dependencies?: ImporterDependencies;
    }
  >;
  snapshots?: Record<string, { dependencies?: Record<string, unknown> }>;
};

export function resolveLockedPlaywrightVersion(lockfileText: string): string {
  let lockfile: Lockfile;
  try {
    lockfile = parse(lockfileText);
  } catch (cause) {
    throw new Error('Invalid YAML in pnpm-lock.yaml', { cause });
  }
  const root = lockfile?.importers?.['.'];
  const web = root?.devDependencies?.['@e2e-dev/web'] ?? root?.dependencies?.['@e2e-dev/web'];
  if (typeof web?.version !== 'string' || !web.version)
    throw new Error('Missing @e2e-dev/web version in pnpm-lock.yaml root importer');
  const key = `@e2e-dev/web@${web.version}`;
  const snapshot = lockfile.snapshots?.[key];
  if (!snapshot) throw new Error(`Missing pnpm-lock.yaml snapshot for ${key}`);
  const version = snapshot.dependencies?.['playwright-core'];
  if (!isStableExactSemver(version))
    throw new Error(`Missing or invalid playwright-core version for ${key}`);
  return version;
}

export function installedPlaywright() {
  const require = createRequire(import.meta.url);
  const webRequire = createRequire(require.resolve('@e2e-dev/web'));
  const { version } = webRequire('playwright-core/package.json') as { version: string };
  const playwright = webRequire('playwright-core') as {
    chromium: {
      executablePath(): string;
      launch(): Promise<{ close(): Promise<void> }>;
    };
    webkit: {
      executablePath(): string;
      launch(): Promise<{ close(): Promise<void> }>;
    };
  };
  return { version, playwright };
}

export function parseBrowserArgs(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: true,
    options: {
      'from-lockfile': { type: 'boolean' },
      target: { type: 'string', default: 'all' },
      'check-launch': { type: 'boolean', default: false },
    },
  });
  if (positionals.length !== 1 || positionals[0] !== 'host' || !values['from-lockfile']) {
    throw new Error(
      'Usage: node scripts/verify-ci-browsers.ts host --from-lockfile [--target <targets>] [--check-launch]',
    );
  }
  const targets = values.target
    .split(',')
    .map((target) => target.trim())
    .filter(Boolean);
  if (!targets.length) throw new Error('Expected a non-empty --target');
  return {
    needsWebKit: targets.includes('all') || targets.includes('webkit'),
    needsChromium: targets.some((target) => target !== 'webkit'),
    checkLaunch: values['check-launch'],
  };
}

function verifyFont() {
  const matched = execFileSync('fc-match', ['-f', '%{file}', 'WenQuanYi Zen Hei'], {
    encoding: 'utf8',
  }).trim();
  if (matched !== EXPECTED_FONT_PATH) {
    throw new Error(`Expected WenQuanYi Zen Hei at ${EXPECTED_FONT_PATH}, got ${matched}`);
  }
}

async function main(argv: string[]) {
  const { needsWebKit, needsChromium, checkLaunch } = parseBrowserArgs(argv);
  const expectedVersion = resolveLockedPlaywrightVersion(readFileSync('pnpm-lock.yaml', 'utf8'));
  const { version, playwright } = installedPlaywright();
  if (version !== expectedVersion) {
    throw new Error(`Expected Playwright ${expectedVersion}, got ${version}`);
  }
  verifyFont();

  const browsers = [
    ...(needsWebKit ? [playwright.webkit] : []),
    ...(needsChromium ? [playwright.chromium] : []),
  ];
  for (const browser of browsers) {
    if (checkLaunch) {
      const launched = await browser.launch();
      await launched.close();
    } else {
      accessSync(browser.executablePath(), constants.X_OK);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
