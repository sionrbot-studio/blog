import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export interface PackagePinDeclarations {
  devEngines?: {
    runtime?: {
      name?: unknown;
      version?: unknown;
      onFail?: unknown;
    };
  };
  packageManager?: unknown;
}

export interface WorkspacePinDeclarations {
  hasNodeVersion: boolean;
  hasRuntimeOnFail: boolean;
  pmOnFail: string | null;
  vitePlusCatalogVersion: string | null;
}

export interface ActualRuntimePins {
  nodeVersion: string;
  pnpmVersion: string;
  vitePlusVersion: string;
}

export interface ReleasePinCheckInput {
  packageJson: PackagePinDeclarations;
  workspaceYaml: string;
  actual: ActualRuntimePins;
}

export interface ReleasePinCheckResult {
  ok: boolean;
  errors: string[];
  declared: {
    node: string | null;
    pnpm: string | null;
    vitePlus: string | null;
  };
  actual: {
    node: string;
    pnpm: string;
    vitePlus: string;
  };
}

const EXACT_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

function stripYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  const commentIndex = trimmed.indexOf(' #');
  return (commentIndex === -1 ? trimmed : trimmed.slice(0, commentIndex)).trim();
}

/** Extract toolchain pin declarations from pnpm-workspace.yaml without external YAML parsers. */
export function parseWorkspacePins(workspaceYaml: string): WorkspacePinDeclarations {
  let hasNodeVersion = false;
  let hasRuntimeOnFail = false;
  let pmOnFail: string | null = null;
  let vitePlusCatalogVersion: string | null = null;
  let inCatalog = false;

  for (const rawLine of workspaceYaml.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const indent = rawLine.length - rawLine.trimStart().length;
    if (indent === 0) {
      inCatalog = /^catalog\s*:(?:\s*#.*)?$/.test(trimmed);
      if (/^nodeVersion\s*:/.test(trimmed)) {
        hasNodeVersion = true;
      }
      if (/^runtimeOnFail\s*:/.test(trimmed)) {
        hasRuntimeOnFail = true;
      }
      const pmMatch = /^pmOnFail\s*:\s*(.+)$/.exec(trimmed);
      if (pmMatch) pmOnFail = stripYamlScalar(pmMatch[1]!);
      continue;
    }

    if (inCatalog) {
      const vpMatch = /^['"]?vite-plus['"]?\s*:\s*(.+)$/.exec(trimmed);
      if (vpMatch) vitePlusCatalogVersion = stripYamlScalar(vpMatch[1]!);
    }
  }

  return { hasNodeVersion, hasRuntimeOnFail, pmOnFail, vitePlusCatalogVersion };
}

function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/, '');
}

/** Verify declared Node, pnpm, and vite-plus pins match both config policy and live runtime. */
export function verifyReleasePins(input: ReleasePinCheckInput): ReleasePinCheckResult {
  const errors: string[] = [];
  const runtime = input.packageJson.devEngines?.runtime;

  const declaredNode =
    typeof runtime?.version === 'string' && EXACT_SEMVER.test(runtime.version.trim())
      ? runtime.version.trim()
      : null;
  if (runtime?.name !== 'node') {
    errors.push(
      `package.json devEngines.runtime.name must be "node" (got ${JSON.stringify(runtime?.name)})`,
    );
  }
  if (!declaredNode) {
    errors.push(
      `package.json devEngines.runtime.version must be an exact version (got ${JSON.stringify(runtime?.version)})`,
    );
  }
  if (runtime?.onFail !== 'error') {
    errors.push(
      `package.json devEngines.runtime.onFail must be "error" (got ${JSON.stringify(runtime?.onFail)})`,
    );
  }

  const pmMatch =
    typeof input.packageJson.packageManager === 'string'
      ? /^pnpm@(.+)$/.exec(input.packageJson.packageManager.trim())
      : null;
  const declaredPnpm = pmMatch && EXACT_SEMVER.test(pmMatch[1]!) ? pmMatch[1]! : null;
  if (!declaredPnpm) {
    errors.push(
      `package.json packageManager must pin an exact pnpm version (got ${JSON.stringify(input.packageJson.packageManager)})`,
    );
  }

  const workspace = parseWorkspacePins(input.workspaceYaml);
  if (workspace.hasNodeVersion) {
    errors.push(
      'pnpm-workspace.yaml must not declare duplicate nodeVersion (package.json devEngines.runtime is the single source of truth)',
    );
  }
  if (workspace.hasRuntimeOnFail) {
    errors.push(
      'pnpm-workspace.yaml must not declare runtimeOnFail (package.json devEngines.runtime.onFail is the single source of truth; pnpm 11 syncs workspace runtimeOnFail over package.json during install)',
    );
  }
  if (workspace.pmOnFail !== 'ignore') {
    errors.push(
      `pnpm-workspace.yaml pmOnFail must be "ignore" (got ${JSON.stringify(workspace.pmOnFail)})`,
    );
  }
  const declaredVitePlus =
    workspace.vitePlusCatalogVersion && EXACT_SEMVER.test(workspace.vitePlusCatalogVersion)
      ? workspace.vitePlusCatalogVersion
      : null;
  if (!declaredVitePlus) {
    errors.push(
      `pnpm-workspace.yaml catalog["vite-plus"] must pin an exact version (got ${JSON.stringify(workspace.vitePlusCatalogVersion)})`,
    );
  }

  const actualNode = normalizeVersion(input.actual.nodeVersion);
  const actualPnpm = normalizeVersion(input.actual.pnpmVersion);
  const actualVitePlus = normalizeVersion(input.actual.vitePlusVersion);

  if (declaredNode && actualNode !== declaredNode) {
    errors.push(`Node.js version mismatch: expected ${declaredNode}, running ${actualNode}`);
  }
  if (declaredPnpm && actualPnpm !== declaredPnpm) {
    errors.push(`pnpm version mismatch: expected ${declaredPnpm}, running ${actualPnpm}`);
  }
  if (declaredVitePlus && actualVitePlus !== declaredVitePlus) {
    errors.push(
      `vite-plus version mismatch: expected ${declaredVitePlus}, installed ${actualVitePlus}`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    declared: {
      node: declaredNode,
      pnpm: declaredPnpm,
      vitePlus: declaredVitePlus,
    },
    actual: {
      node: actualNode,
      pnpm: actualPnpm,
      vitePlus: actualVitePlus,
    },
  };
}

function readInstalledVitePlusVersion(): string {
  const require = createRequire(import.meta.url);
  const pkg = require('vite-plus/package.json') as { version?: unknown };
  if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
    throw new Error('Could not read installed vite-plus/package.json version');
  }
  return pkg.version.trim();
}

function readActivePnpmVersion(): string {
  return execFileSync('pnpm', ['--version'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15_000,
  }).trim();
}

function main(): void {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as PackagePinDeclarations;
  const workspaceYaml = readFileSync('pnpm-workspace.yaml', 'utf8');
  const result = verifyReleasePins({
    packageJson,
    workspaceYaml,
    actual: {
      nodeVersion: process.version,
      pnpmVersion: readActivePnpmVersion(),
      vitePlusVersion: readInstalledVitePlusVersion(),
    },
  });

  if (!result.ok) {
    console.error('Release pin verification failed:');
    for (const error of result.errors) {
      console.error(`  - ${error}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `Verified release pins: node=${result.actual.node} pnpm=${result.actual.pnpm} vite-plus=${result.actual.vitePlus}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
