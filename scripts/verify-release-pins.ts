import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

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

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseWorkspacePins(workspaceYaml: string): WorkspacePinDeclarations {
  const workspace: unknown = parse(workspaceYaml);
  if (!isMapping(workspace) || !isMapping(workspace.catalog)) {
    throw new Error('workspace root and catalog must be mappings');
  }
  const version = workspace.catalog['vite-plus'];
  return {
    hasNodeVersion: Object.hasOwn(workspace, 'nodeVersion'),
    hasRuntimeOnFail: Object.hasOwn(workspace, 'runtimeOnFail'),
    pmOnFail: typeof workspace.pmOnFail === 'string' ? workspace.pmOnFail : null,
    vitePlusCatalogVersion: typeof version === 'string' ? version : null,
  };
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

  let declaredVitePlus: string | null = null;
  try {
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
    declaredVitePlus =
      workspace.vitePlusCatalogVersion && EXACT_SEMVER.test(workspace.vitePlusCatalogVersion)
        ? workspace.vitePlusCatalogVersion
        : null;
    if (!declaredVitePlus) {
      errors.push(
        `pnpm-workspace.yaml catalog["vite-plus"] must pin an exact version (got ${JSON.stringify(workspace.vitePlusCatalogVersion)})`,
      );
    }
  } catch (error) {
    errors.push(`pnpm-workspace.yaml: ${String(error)}`);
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
