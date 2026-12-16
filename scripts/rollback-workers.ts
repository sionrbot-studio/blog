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
  reason: string;
}

export interface RollbackResult {
  mode: 'instant' | 'rebuild';
  versionId: string | null;
}

export interface RollbackRunner {
  listVersions(worker: string): WorkerVersion[];
  deployVersion(worker: string, versionId: string): void;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORKER_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/i;
const SAFE_TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;

export function isUuid(ref: string): boolean {
  return UUID_PATTERN.test(ref.trim());
}

export function parseRollbackArgs(argv: readonly string[]): RollbackOptions {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: false,
    options: {
      worker: { type: 'string' },
      'version-ref': { type: 'string' },
      reason: { type: 'string' },
    },
  });
  if (positionals.length > 0) {
    throw new Error(
      'Usage: node scripts/rollback-workers.ts --worker <name> --version-ref <tag-or-uuid> --reason <text>',
    );
  }
  const worker = values.worker?.trim() ?? '';
  const versionRef = values['version-ref']?.trim() ?? '';
  const reason = values.reason?.trim() ?? '';
  if (!worker || !WORKER_NAME_PATTERN.test(worker)) {
    throw new Error(`Invalid --worker name: ${JSON.stringify(worker)}`);
  }
  if (
    !versionRef ||
    versionRef.includes('..') ||
    (!isUuid(versionRef) && !SAFE_TAG_PATTERN.test(versionRef))
  ) {
    throw new Error(`Invalid --version-ref: ${JSON.stringify(versionRef)}`);
  }
  if (!reason) {
    throw new Error('Rollback requires a non-empty --reason');
  }
  return { worker, versionRef, reason };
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

export function executeRollback(options: RollbackOptions, runner: RollbackRunner): RollbackResult {
  const versionId = isUuid(options.versionRef)
    ? options.versionRef
    : resolveWorkerVersionId(runner.listVersions(options.worker), options.versionRef);

  if (!versionId) {
    return { mode: 'rebuild', versionId: null };
  }

  runner.deployVersion(options.worker, versionId);
  return { mode: 'instant', versionId };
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
    listVersions(worker: string): WorkerVersion[] {
      const stdout = runCf([
        'workers',
        'versions',
        'list',
        '--worker',
        worker,
        '--per-page',
        '100',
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

function writeGithubOutput(result: RollbackResult): void {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  appendFileSync(outputPath, `mode=${result.mode}\nversion_id=${result.versionId ?? ''}\n`, 'utf8');
}

function main(): void {
  const options = parseRollbackArgs(process.argv.slice(2));
  const result = executeRollback(options, createCfRunner());
  writeGithubOutput(result);

  if (result.mode === 'instant') {
    console.log(
      `Rolled back worker ${options.worker} to version ${result.versionId} (ref=${options.versionRef}, reason=${options.reason})`,
    );
    return;
  }

  console.log(
    `Worker version tag ${options.versionRef} was not found in ${options.worker} version history; falling back to rebuild mode.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
