import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { access, appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { projectRoot, type BuildFixture } from './build-fixture.ts';
import { prepareE2EVariant } from './e2e-variants.ts';
import {
  assertBuiltDist,
  e2eRoutingTags,
  targetExcludeTags,
  type E2EManifest,
  type E2ERoutingTag,
  type E2ETargetName,
} from './e2e-targets.ts';

export type E2ERunMode = E2EManifest['mode'] | 'live';

export interface ParsedE2EArgs {
  mode: E2ERunMode;
  variant?: E2EManifest['variant'];
  list: boolean;
  archive: boolean;
  forwarded: string[];
}

export interface PlannedTargetRun {
  key: string;
  targets: string[];
  excludeTags: readonly string[];
  args: string[];
}

const valueFlags = new Set([
  '--target',
  '--grep',
  '--grep-invert',
  '--tag',
  '--tag-mode',
  '--exclude-tag',
  '--repeat-each',
  '--max-failures',
  '--max-duration',
  '--action-timeout',
  '--assertion-timeout',
  '--retries',
  '--workers',
  '--shard',
  '--reporter',
  '--trace',
  '--video',
  '--agent',
  '--cache-dir',
  '--changed-since',
  '--timings',
]);
const switches = new Set([
  '--no-cache',
  '--strict-cache',
  '--fully-parallel',
  '--headed',
  '--debug',
  '--ai-trace',
  '--last-failed',
  '--step',
  '--update-snapshots',
  '-u',
  '--watch',
  '-w',
  '--pass-with-no-tests',
]);

export function parseE2EArgs(argv: readonly string[]): ParsedE2EArgs {
  const args = [...argv];
  const mode = args.shift();
  if (mode !== 'ai' && mode !== 'deterministic' && mode !== 'live')
    throw new Error('Expected deterministic, ai or live');
  let variant: E2EManifest['variant'] | undefined =
    mode === 'live' ? undefined : mode === 'ai' ? 'rendering' : 'default';
  const forwarded: string[] = [];
  let list = false;
  let archive = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') continue;
    if (arg === '--variant') {
      if (mode === 'live') throw new Error('live mode does not support --variant');
      const value = args[++i];
      if (
        value !== 'default' &&
        value !== 'rendering' &&
        value !== 'configured-forms' &&
        value !== 'i18n'
      )
        throw new Error('Unknown variant');
      variant = value;
    } else if (arg === '--list') list = true;
    else if (arg === '--archive') archive = true;
    else if (valueFlags.has(arg)) {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      forwarded.push(arg, value);
    } else if (
      switches.has(arg) ||
      (!arg.includes('..') && /^tests\/e2e\/[\w/.-]+\.e2e\.ts(?::\d+)?$/.test(arg))
    )
      forwarded.push(arg);
    else throw new Error(`Unsupported argument: ${arg}`);
  }
  if (mode === 'ai' && variant !== 'rendering')
    throw new Error(`${variant} is a deterministic-only variant`);
  // WebKit is explicitly selectable; the everyday default is Chromium at two widths.
  if (!forwarded.includes('--target')) forwarded.push('--target', 'desktop,narrow');
  return mode === 'live'
    ? { mode, list, archive, forwarded }
    : { mode, variant, list, archive, forwarded };
}

function isKnownTarget(value: string): value is E2ETargetName {
  return Object.hasOwn(targetExcludeTags, value);
}

const routingTagSet = new Set<string>(e2eRoutingTags);

/** Scan a deterministic variant's spec files for viewport/engine routing tags. */
export function detectVariantRoutingTags(
  variant: E2EManifest['variant'],
  root = projectRoot,
): ReadonlySet<E2ERoutingTag> {
  const dir = join(root, 'tests/e2e/deterministic', variant);
  const found = new Set<E2ERoutingTag>();
  if (!existsSync(dir)) return found;
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.e2e.ts')) {
        const source = readFileSync(full, 'utf8');
        for (const [, tag] of source.matchAll(/['"]([\w-]+-only|desktop-or-webkit)['"]/g)) {
          if (tag && routingTagSet.has(tag)) found.add(tag as E2ERoutingTag);
        }
      }
    }
  };
  walk(dir);
  return found;
}

/**
 * Split multi-target deterministic runs by distinct tag-exclusion rules so every target
 * enforces `targetExcludeTags` consistently across local and CI invocations.
 * When `activeRoutingTags` is provided, variants with no routing tags stay in one shared-preview pass.
 */
export function planTargetRuns(
  mode: E2ERunMode,
  forwarded: readonly string[],
  options: {
    readonly list?: boolean;
    readonly activeRoutingTags?: ReadonlySet<E2ERoutingTag>;
  } = {},
): PlannedTargetRun[] {
  if (mode !== 'deterministic') {
    return [{ key: 'all', targets: [], excludeTags: [], args: [...forwarded] }];
  }
  const targets: string[] = [];
  const baseArgs: string[] = [];
  for (let i = 0; i < forwarded.length; i++) {
    const arg = forwarded[i]!;
    if (arg === '--target') {
      const value = forwarded[++i] ?? '';
      for (const name of value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)) {
        if (!targets.includes(name)) targets.push(name);
      }
    } else if (valueFlags.has(arg)) {
      baseArgs.push(arg, forwarded[++i]!);
    } else {
      baseArgs.push(arg);
    }
  }
  if (targets.length === 0) {
    return [{ key: 'all', targets: [], excludeTags: [], args: [...forwarded] }];
  }
  const grouped = new Map<string, { targets: string[]; excludeTags: readonly string[] }>();
  for (const target of targets) {
    const rawExclude = isKnownTarget(target) ? targetExcludeTags[target] : [];
    const excludeTags =
      options.activeRoutingTags === undefined
        ? rawExclude
        : rawExclude.filter((tag) => options.activeRoutingTags!.has(tag));
    const signature = excludeTags.join(',');
    const existing = grouped.get(signature);
    if (existing) existing.targets.push(target);
    else grouped.set(signature, { targets: [target], excludeTags });
  }
  const groups = [...grouped.values()];
  const autoPassWithNoTests =
    groups.length > 1 && !options.list && !baseArgs.includes('--pass-with-no-tests');
  return groups.map(({ targets: groupTargets, excludeTags }) => {
    const args = [...baseArgs, '--target', groupTargets.join(',')];
    if (excludeTags.length > 0) args.push('--exclude-tag', excludeTags.join(','));
    if (autoPassWithNoTests) args.push('--pass-with-no-tests');
    return {
      key: groupTargets.join('-'),
      targets: groupTargets,
      excludeTags,
      args,
    };
  });
}

async function reserveFreePort(): Promise<number> {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function readSelectedCount(reportDir: string): Promise<number> {
  const reportPath = join(reportDir, 'report.json');
  if (!existsSync(reportPath)) return 0;
  try {
    const parsed = JSON.parse(await readFile(reportPath, 'utf8')) as {
      run?: { summary?: { selected?: unknown } };
    };
    return typeof parsed.run?.summary?.selected === 'number' ? parsed.run.summary.selected : 0;
  } catch {
    return 0;
  }
}

async function main() {
  const { mode, variant, list, archive, forwarded } = parseE2EArgs(process.argv.slice(2));
  const plannedRuns = planTargetRuns(mode, forwarded, {
    list,
    activeRoutingTags:
      mode === 'deterministic' && variant ? detectVariantRoutingTags(variant) : undefined,
  });
  // Container checkout ownership may differ; trust only this invocation's project root.
  // Git 2.43 compares this literally, so resolve symlinks and the URL's trailing slash.
  const gitArgs = ['-c', `safe.directory=${realpathSync(projectRoot)}`];
  const sourceSha = execFileSync('git', [...gitArgs, 'rev-parse', 'HEAD'], {
    cwd: projectRoot,
    encoding: 'utf8',
  }).trim();
  const sourceDirty =
    execFileSync('git', [...gitArgs, 'status', '--porcelain'], {
      cwd: projectRoot,
      encoding: 'utf8',
    }).trim() !== '';
  const runFolder = archive ? `${Date.now()}-${randomUUID()}` : 'latest';
  const reportDir = variant
    ? join(projectRoot, '.e2e', 'runs', runFolder, mode, variant)
    : join(projectRoot, '.e2e', 'runs', runFolder, mode);
  await mkdir(reportDir, { recursive: true });
  await rm(join(reportDir, 'orchestrator.log'), { force: true });
  console.log(`E2E diagnostics: ${reportDir}`);
  let fixture: BuildFixture | undefined;
  let runner: ReturnType<typeof spawn> | undefined;
  let runnerDone: Promise<number> | undefined;
  let cleanup: Promise<void> | undefined;
  let shuttingDown = false;
  const stopRunner = () => {
    shuttingDown = true;
    return (cleanup ??= (async () => {
      if (runner && runner.exitCode === null && runner.signalCode === null) runner.kill('SIGTERM');
      await runnerDone;
    })());
  };
  const started = performance.now();
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve('e2e')), 'cli/bin.js');

  if (mode === 'live') {
    const appUrl = process.env.APP_URL?.trim();
    const onSignal = () => {
      void stopRunner();
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    try {
      if (!list && !appUrl) assertBuiltDist();
      const env = { ...process.env };
      delete env.E2E_RUN_MANIFEST;
      const command = [cli, list ? 'list' : 'run', '--config', 'e2e.config.ts', ...forwarded];
      runner = spawn(process.execPath, command, {
        cwd: projectRoot,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let combinedOutput = '';
      for (const [stream, destination] of [
        [runner.stdout!, process.stdout],
        [runner.stderr!, process.stderr],
      ] as const) {
        stream.setEncoding('utf8').on('data', (chunk: string) => {
          combinedOutput += chunk;
          destination.write(chunk);
        });
      }
      runnerDone = new Promise<number>((resolve, reject) => {
        runner!.once('error', reject);
        runner!.once('close', (code, signal) => resolve(code ?? (signal ? 130 : 3)));
      });
      const exitCode = await runnerDone;
      await writeFile(join(reportDir, 'runner.log'), combinedOutput);
      process.exitCode = exitCode;
    } catch (error) {
      await appendFile(join(reportDir, 'orchestrator.log'), `${String(error)}\n`);
      console.error(error);
      process.exitCode = 3;
    } finally {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      try {
        await stopRunner();
      } catch (error) {
        await appendFile(join(reportDir, 'orchestrator.log'), `${String(error)}\n`);
        console.error(error);
        process.exitCode = 3;
      } finally {
        await writeFile(
          join(reportDir, 'result.json'),
          JSON.stringify(
            {
              code: process.exitCode,
              durationMs: performance.now() - started,
              node: process.version,
              sourceSha,
              sourceDirty,
              appUrl: appUrl || undefined,
            },
            null,
            2,
          ),
        );
      }
    }
    return;
  }

  try {
    if (!variant) throw new Error(`Expected variant for ${mode} mode`);
    fixture = await prepareE2EVariant(variant);
    fixture.beforeDispose(stopRunner);
    const root = fixture.root;
    await access(join(root, 'dist/index.html'));
    const siteUrl = fixture.env.SITE_URL;
    if (!siteUrl) throw new Error('The E2E fixture must declare its deployment URL');
    if (shuttingDown) throw new Error('E2E invocation interrupted');
    const multiPass = plannedRuns.length > 1;
    let combinedOutput = '';
    const summaries: string[] = [];
    let totalSelected = 0;
    let overallCode = 0;

    for (const planned of plannedRuns) {
      if (shuttingDown) throw new Error('E2E invocation interrupted');
      const passReportDir = multiPass ? join(reportDir, planned.key) : reportDir;
      await mkdir(passReportDir, { recursive: true });
      const port = await reserveFreePort();
      const manifest: E2EManifest = {
        port,
        mode,
        variant,
        siteUrl,
        sourceSha,
        sourceDirty,
        root,
        dist: join(root, 'dist'),
        reportDir: passReportDir,
        testsGlob: `tests/e2e/${mode}/${variant}/**/*.e2e.ts`,
      };
      const manifestPath = join(passReportDir, 'manifest.json');
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
      const command = [cli, list ? 'list' : 'run', '--config', 'e2e.config.ts', ...planned.args];
      runner = spawn(process.execPath, command, {
        cwd: projectRoot,
        env: { ...process.env, E2E_RUN_MANIFEST: manifestPath },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let passOutput = '';
      for (const [stream, destination] of [
        [runner.stdout!, process.stdout],
        [runner.stderr!, process.stderr],
      ] as const) {
        stream.setEncoding('utf8').on('data', (chunk: string) => {
          passOutput += chunk;
          combinedOutput += chunk;
          destination.write(chunk);
        });
      }
      runnerDone = new Promise<number>((resolve, reject) => {
        runner!.once('error', reject);
        runner!.once('close', (code, signal) => resolve(code ?? (signal ? 130 : 3)));
      });
      const passCode = await runnerDone;
      if (multiPass) await writeFile(join(passReportDir, 'runner.log'), passOutput);
      if (passCode !== 0 && overallCode === 0) overallCode = passCode;
      if (!list) {
        totalSelected += await readSelectedCount(passReportDir);
        const summaryPath = join(passReportDir, 'summary.md');
        if (multiPass && existsSync(summaryPath)) {
          summaries.push(
            `#### Target: \`${planned.targets.join(',')}\`\n\n${(await readFile(summaryPath, 'utf8')).trim()}`,
          );
        }
      }
    }

    await writeFile(join(reportDir, 'runner.log'), combinedOutput);
    if (multiPass && summaries.length > 0) {
      await writeFile(join(reportDir, 'summary.md'), `${summaries.join('\n\n')}\n`);
    }
    if (
      multiPass &&
      !list &&
      overallCode === 0 &&
      totalSelected === 0 &&
      !forwarded.includes('--pass-with-no-tests')
    ) {
      const message = `No tests selected across targets (${plannedRuns.map((run) => run.targets.join(',')).join(' | ')})`;
      await appendFile(join(reportDir, 'orchestrator.log'), `${message}\n`);
      console.error(message);
      overallCode = 1;
    }
    process.exitCode = overallCode;
  } catch (error) {
    await appendFile(join(reportDir, 'orchestrator.log'), `${String(error)}\n`);
    console.error(error);
    process.exitCode = 3;
  } finally {
    try {
      if (fixture) await fixture.dispose();
      else await stopRunner();
    } catch (error) {
      await appendFile(join(reportDir, 'orchestrator.log'), `${String(error)}\n`);
      console.error(error);
      process.exitCode = 3;
    } finally {
      await writeFile(
        join(reportDir, 'result.json'),
        JSON.stringify(
          {
            code: process.exitCode,
            durationMs: performance.now() - started,
            node: process.version,
            sourceSha,
            sourceDirty,
            fixtureReport: fixture?.reportDir,
          },
          null,
          2,
        ),
      );
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
