import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vite-plus/test';
import { projectRoot } from '../../support/build-fixture.ts';

function listBuildTestFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listBuildTestFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      files.push(relative(projectRoot, full).replaceAll('\\', '/'));
    }
  }
  return files.toSorted();
}

interface PartitionProbeResult {
  weights: Record<string, number>;
  orderedAll: string[];
  shard1: string[];
  shard2: string[];
  integrationShard1: string[];
  sorted1: string[];
  sorted2: string[];
  load1: number;
  load2: number;
  unknownWeight: number;
  unknownShard1: string[];
  unknownShard2: string[];
  threeShards: string[][];
  errors: string[];
}

/**
 * Evaluate the exported sequencer helpers from `vite.config.ts` in an isolated Node process
 * so importing `vite-plus` never installs process-level globals inside the test worker.
 */
function probeBuildSequencer(actualFiles: readonly string[], unknownFile: string) {
  const configUrl = pathToFileURL(join(projectRoot, 'vite.config.ts')).href;
  const script = `
    import { join, relative } from 'node:path';
    import {
      BuildBalancedSequencer,
      buildFileWeights,
      partitionBuildFiles,
      sortBuildFiles,
      weightForBuildFile,
    } from ${JSON.stringify(configUrl)};
    const root = ${JSON.stringify(projectRoot)};
    const files = JSON.parse(process.argv[1]);
    const unknown = process.argv[2];
    const id = (file) => file;
    const orderedAll = sortBuildFiles(files, id);
    const shard1 = partitionBuildFiles(files, id, 1, 2);
    const shard2 = partitionBuildFiles(files, id, 2, 2);
    const load = (list) => list.reduce((sum, file) => sum + weightForBuildFile(file), 0);
    const withUnknown = [...files, unknown];
    const sequencer = new BuildBalancedSequencer({
      config: { root, shard: { index: 1, count: 2 }, sequence: { seed: 42 } },
    });
    const specs = files.map((relPath) => ({
      project: { name: 'integration', config: { sequence: { groupOrder: 1 } } },
      moduleId: join(root, relPath),
      pool: 'forks',
    }));
    const integrationShard1 = (await sequencer.shard(specs)).map((spec) =>
      relative(root, spec.moduleId).replaceAll('\\\\', '/'),
    );
    const errors = [];
    for (const [index, count] of [[0, 2], [3, 2], [1, 0]]) {
      try {
        partitionBuildFiles(files, id, index, count);
        errors.push('no-error');
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    console.log(JSON.stringify({
      weights: buildFileWeights,
      orderedAll,
      shard1,
      shard2,
      integrationShard1,
      sorted1: sortBuildFiles(shard1, id),
      sorted2: sortBuildFiles(shard2, id),
      load1: load(shard1),
      load2: load(shard2),
      unknownWeight: weightForBuildFile(unknown),
      unknownShard1: partitionBuildFiles(withUnknown, id, 1, 2),
      unknownShard2: partitionBuildFiles(withUnknown, id, 2, 2),
      threeShards: [1, 2, 3].map((index) => partitionBuildFiles(files, id, index, 3)),
      errors,
    }));
  `;
  const stdout = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', script, JSON.stringify(actualFiles), unknownFile],
    { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return JSON.parse(stdout) as PartitionProbeResult;
}

describe('BuildBalancedSequencer partitioning', () => {
  const actualIntegrationFiles = listBuildTestFiles(join(projectRoot, 'test/integration'));
  const unknown = 'test/integration/brand-new-contract.test.ts';
  const probe = probeBuildSequencer(actualIntegrationFiles, unknown);

  test('covers every real test/integration file exactly once across 2 shards with balanced load', () => {
    expect(actualIntegrationFiles.length).toBeGreaterThanOrEqual(24);
    expect(Object.keys(probe.weights).toSorted()).toEqual(actualIntegrationFiles);
    const combined = [...probe.shard1, ...probe.shard2];
    expect(new Set(combined).size).toBe(combined.length);
    expect(combined.toSorted()).toEqual(actualIntegrationFiles);
    expect(probe.integrationShard1).toEqual(probe.shard1);

    // Heaviest-first ordering inside each shard so slowest files launch at t=0.
    expect(probe.shard1).toEqual(probe.sorted1);
    expect(probe.shard2).toEqual(probe.sorted2);

    // Shard weights stay within 10% of each other and split the two slowest files apart.
    expect(Math.abs(probe.load1 - probe.load2) / Math.max(probe.load1, probe.load2)).toBeLessThan(
      0.1,
    );
    const [heaviest, secondHeaviest] = probe.orderedAll;
    expect(probe.shard1.includes(heaviest!)).not.toBe(probe.shard1.includes(secondHeaviest!));
  });

  test('never drops a newly added integration test file absent from buildFileWeights', () => {
    expect(Object.hasOwn(probe.weights, unknown)).toBe(false);
    expect(probe.unknownWeight).toBe(1);

    const combined = [...probe.unknownShard1, ...probe.unknownShard2];
    expect(combined.filter((file) => file === unknown)).toHaveLength(1);
    expect(combined.toSorted()).toEqual([...actualIntegrationFiles, unknown].toSorted());
  });

  test('validates shard bounds and supports arbitrary shard counts', () => {
    expect(probe.threeShards.flat().toSorted()).toEqual(actualIntegrationFiles);
    expect(probe.errors[0]).toMatch(/Invalid shard index/);
    expect(probe.errors[1]).toMatch(/Invalid shard index/);
    expect(probe.errors[2]).toMatch(/Invalid shard count/);
  });
});
