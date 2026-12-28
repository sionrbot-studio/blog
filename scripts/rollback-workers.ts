import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export interface WorkerVersion {
  id?: string;
  version_id?: string;
  created_on?: string;
  annotations?: Record<string, unknown>;
  metadata?: {
    created_on?: string;
    annotations?: Record<string, unknown>;
  };
}

export interface RollbackOptions {
  worker: string;
  versionRef: string;
}

export interface RollbackRunner {
  listVersions(worker: string, page: number, perPage: number): WorkerVersion[];
  deployVersion(worker: string, versionId: string): void;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORKER_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/i;
const SAFE_TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;

export function isUuid(ref: string): boolean {
  return UUID_PATTERN.test(ref.trim());
}

export function parseRollbackArgs(
  argv: readonly string[],
): RollbackOptions | { worker: string; capturePrevious: true } {
  const { values } = parseArgs({
    args: [...argv],
    allowPositionals: false,
    options: {
      worker: { type: 'string' },
      'version-ref': { type: 'string' },
      'capture-previous': { type: 'boolean' },
    },
  });
  const worker = values.worker?.trim() ?? '';
  const versionRef = values['version-ref']?.trim() ?? '';
  if (!worker || !WORKER_NAME_PATTERN.test(worker)) {
    throw new Error(`Invalid --worker name: ${JSON.stringify(worker)}`);
  }
  if (values['capture-previous']) {
    if (values['version-ref'] !== undefined)
      throw new Error('Choose either --version-ref or --capture-previous');
    return { worker, capturePrevious: true };
  }
  if (
    !versionRef ||
    versionRef.includes('..') ||
    (!isUuid(versionRef) && !SAFE_TAG_PATTERN.test(versionRef))
  ) {
    throw new Error(`Invalid --version-ref: ${JSON.stringify(versionRef)}`);
  }
  return { worker, versionRef };
}

type ActiveDeployment =
  | { status: 'captured'; versionId: string }
  | {
      status:
        | 'empty history'
        | 'split traffic'
        | 'unexpected response'
        | 'deployment lookup failed';
    };

export function parseActiveDeploymentVersion(stdout: string): ActiveDeployment {
  const unexpected = { status: 'unexpected response' } as const;
  try {
    const parsed = JSON.parse(stdout);
    const result = parsed?.result ?? parsed;
    const deployments = Array.isArray(result) ? result : result?.deployments;
    if (!Array.isArray(deployments)) return unexpected;
    if (!deployments.length) return { status: 'empty history' };
    const versions = deployments[0]?.versions;
    if (!Array.isArray(versions) || !versions.length) return unexpected;
    if (versions.length > 1) return { status: 'split traffic' };
    const version = versions[0];
    if (
      version?.percentage !== 100 ||
      typeof version.version_id !== 'string' ||
      !UUID_PATTERN.test(version.version_id)
    )
      return unexpected;
    return { status: 'captured', versionId: version.version_id };
  } catch {
    return unexpected;
  }
}

export function capturePreviousVersion(worker: string): ActiveDeployment {
  try {
    return parseActiveDeploymentVersion(
      runCf(['workers', 'deployments', 'list', '--worker', worker, '--per-page', '1']),
    );
  } catch {
    return { status: 'deployment lookup failed' };
  }
}

export function parseVersionsList(stdout: string): WorkerVersion[] {
  const parsed: unknown = JSON.parse(stdout);
  if (Array.isArray(parsed)) return parsed as WorkerVersion[];
  if (parsed && typeof parsed === 'object') {
    const container = parsed as {
      result?: unknown;
      items?: unknown;
      versions?: unknown;
    };
    const candidates = container.result ?? container.items ?? container.versions;
    if (Array.isArray(candidates)) return candidates as WorkerVersion[];
    if (candidates && typeof candidates === 'object' && 'items' in candidates) {
      const nested = (candidates as { items?: unknown }).items;
      if (Array.isArray(nested)) return nested as WorkerVersion[];
    }
  }
  throw new Error('Unexpected JSON structure from cf workers versions list');
}

function versionIdOf(version: WorkerVersion): string | null {
  const candidate = version.id ?? version.version_id;
  return typeof candidate === 'string' && isUuid(candidate) ? candidate : null;
}

function versionTagOf(version: WorkerVersion): string | null {
  const direct = version.annotations?.['workers/tag'];
  if (typeof direct === 'string') return direct;
  const nested = version.metadata?.annotations?.['workers/tag'];
  return typeof nested === 'string' ? nested : null;
}

function createdTimestampOf(version: WorkerVersion): number {
  const raw = version.metadata?.created_on ?? version.created_on;
  if (typeof raw !== 'string') return Number.NaN;
  return Date.parse(raw);
}

/** Find the newest Worker version UUID whose workers/tag annotation matches versionRef. */
export function resolveWorkerVersionId(
  versions: readonly WorkerVersion[],
  versionRef: string,
): string | null {
  const ref = versionRef.trim();
  if (isUuid(ref)) return ref;

  const matches = versions
    .map((version, index) => ({
      index,
      id: versionIdOf(version),
      tag: versionTagOf(version),
      createdMs: createdTimestampOf(version),
    }))
    .filter(
      (entry): entry is { index: number; id: string; tag: string; createdMs: number } =>
        entry.id !== null && entry.tag === ref,
    );

  if (matches.length === 0) return null;

  matches.sort((a, b) => {
    const aValid = Number.isFinite(a.createdMs);
    const bValid = Number.isFinite(b.createdMs);
    if (aValid && bValid && a.createdMs !== b.createdMs) return b.createdMs - a.createdMs;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return a.index - b.index;
  });

  return matches[0]!.id;
}

export function buildDeploymentsVersionsArg(versionId: string): string {
  if (!isUuid(versionId)) {
    throw new Error(`Expected a Worker version UUID, got ${JSON.stringify(versionId)}`);
  }
  return JSON.stringify([{ version_id: versionId, percentage: 100 }]);
}

const VERSION_LIMIT = 100;
const PAGE_SIZE = 20;

export function executeRollback(
  { worker, versionRef }: RollbackOptions,
  runner: RollbackRunner,
): string {
  const versions: WorkerVersion[] = [];
  if (!isUuid(versionRef)) {
    for (let page = 1; versions.length < VERSION_LIMIT; page++) {
      const batch = runner.listVersions(worker, page, PAGE_SIZE);
      versions.push(...batch.slice(0, VERSION_LIMIT - versions.length));
      if (batch.length < PAGE_SIZE) break;
    }
  }
  const versionId = resolveWorkerVersionId(versions, versionRef);
  if (!versionId) {
    throw new Error(
      `Tag ${versionRef} not found in the latest ${VERSION_LIMIT} Worker versions. Run deploy-site.yml with explicit code_ref and content_ref to rebuild.`,
    );
  }
  runner.deployVersion(worker, versionId);
  return versionId;
}

function runCf(args: readonly string[]): string {
  return execFileSync('vp', ['exec', 'cf', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function createCfRunner(): RollbackRunner {
  return {
    listVersions(worker: string, page: number, perPage: number): WorkerVersion[] {
      const stdout = runCf([
        'workers',
        'versions',
        'list',
        '--worker',
        worker,
        '--page',
        String(page),
        '--per-page',
        String(perPage),
      ]);
      return parseVersionsList(stdout);
    },
    deployVersion(worker: string, versionId: string): void {
      runCf([
        'workers',
        'deployments',
        'create',
        '--worker',
        worker,
        '--strategy',
        'percentage',
        '--versions',
        buildDeploymentsVersionsArg(versionId),
      ]);
    },
  };
}

function main(): void {
  const options = parseRollbackArgs(process.argv.slice(2));
  const output = process.env.GITHUB_OUTPUT;
  if ('capturePrevious' in options) {
    const previous = capturePreviousVersion(options.worker);
    const id = previous.status === 'captured' ? previous.versionId : '';
    if (output)
      appendFileSync(
        output,
        `previous_version_id=${id}\nprevious_version_status=${previous.status}\n`,
      );
    console.log(`Previous Worker version: ${id || previous.status}`);
    return;
  }
  const versionId = executeRollback(options, createCfRunner());
  if (output) appendFileSync(output, `version_id=${versionId}\n`);
  console.log(`Rolled back worker ${options.worker} to version ${versionId}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
