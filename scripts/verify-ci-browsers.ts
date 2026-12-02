import { execFileSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const EXPECTED_FONT_PATH = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc';

export function parsePlaywrightImageVersion(imageRef: string): string {
  const match = /:v(\d+\.\d+\.\d+)-[a-z0-9]+@sha256:[a-f0-9]{64}$/u.exec(imageRef.trim());
  if (!match) {
    throw new Error(`Expected digest-pinned Playwright image reference, got: ${imageRef}`);
  }
  return match[1]!;
}

export function resolveLockedPlaywrightVersion(lockfileText: string): string {
  const webMatch = /'@e2e-dev\/web':\s*\n\s*specifier:[^\n]*\n\s*version:\s*([^\s]+)/u.exec(
    lockfileText,
  );
  if (!webMatch) {
    throw new Error('Could not find @e2e-dev/web version in pnpm-lock.yaml');
  }
  const webVersion = webMatch[1]!;
  const escaped = webVersion.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const snapshotMatch = new RegExp(
    `'@e2e-dev/web@${escaped}':\\s*\\n\\s*dependencies:\\s*\\n(?:\\s+[^\\n]+\\n)*?\\s+playwright-core:\\s*([^\\s]+)`,
    'u',
  ).exec(lockfileText);
  if (!snapshotMatch) {
    throw new Error(`Could not find playwright-core dependency for @e2e-dev/web@${webVersion}`);
  }
  return snapshotMatch[1]!;
}

function installedPlaywright() {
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

function readFlag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
  return value;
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
  const mode = argv[0];
  if (mode !== 'version' && mode !== 'container') {
    throw new Error('Usage: node scripts/verify-ci-browsers.ts <version|container> [options]');
  }
  const expectedImage = readFlag(argv, '--image');
  const expectedVersion = expectedImage
    ? parsePlaywrightImageVersion(expectedImage)
    : readFlag(argv, '--expected');
  if (!expectedVersion) {
    throw new Error('Pass --expected <version> or --image <pinned-playwright-image>');
  }
  const { version, playwright } = installedPlaywright();
  if (version !== expectedVersion) {
    throw new Error(`Expected Playwright ${expectedVersion}, got ${version}`);
  }
  const extraExpected = readFlag(argv, '--lock-expected');
  if (extraExpected && version !== extraExpected) {
    throw new Error(`Expected locked Playwright ${extraExpected}, got ${version}`);
  }
  if (mode === 'version') return;

  verifyFont();

  const target = readFlag(argv, '--target') ?? 'desktop,narrow,webkit';
  const targets = new Set(target.split(',').filter(Boolean));
  const checkLaunch = argv.includes('--check-launch');
  const needsWebKit = targets.has('webkit');
  const needsChromium = [...targets].some((entry) => entry !== 'webkit');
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
