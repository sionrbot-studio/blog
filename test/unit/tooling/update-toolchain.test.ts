import { describe, expect, test } from 'vite-plus/test';
import {
  BRANCH_BY_TOOL,
  compareSemver,
  decideBranchAction,
  evaluateCandidateRelease,
  formatPrTitle,
  isStableExactSemver,
  renderFailureIssueBody,
  renderPrBody,
  validateChangedFiles,
  validatePackageJsonDiff,
  validateWorkspaceYamlDiff,
} from '../../../scripts/update-toolchain.ts';

const mature = '2026-12-23T00:00:00.000Z';
const young = '2026-12-23T00:00:00.001Z';
const nowMs = Date.parse('2026-12-24T00:00:00Z');
const latest = '1.12.0';
const core = '@voidzero-dev/vite-plus-core';
const catalog = { 'vite-plus': latest, vite: `npm:${core}@8.4.5000`, vitest: '5.1.2' };
const dependencies = { vite: catalog.vite, vitest: '=5.1.2', tsrs: '=7.1.0' };
const registryDoc = {
  'dist-tags': { latest },
  time: { [latest]: mature },
  versions: { [latest]: { dependencies } },
};
const release = { tool: 'vite-plus', currentVersion: '1.10.0', registryDoc, nowMs } as const;

describe('registry selection', () => {
  test.each(['0.0.0', '12.31.0', '1.10.203'])('accepts %s', (version) => {
    expect(isStableExactSemver(version)).toBe(true);
  });
  test.each([
    '1.0',
    '01.2.3',
    '0.0.00',
    'v1.0.0',
    '^1.0.0',
    '1.0.0+abc',
    '1.0.0-beta.1',
    'latest',
    '1.0.0 ',
  ])('rejects %s', (version) => {
    expect(isStableExactSemver(version)).toBe(false);
    expect(() => compareSemver(version, latest)).toThrow();
    expect(() =>
      evaluateCandidateRelease({
        ...release,
        registryDoc: { ...registryDoc, 'dist-tags': { latest: version } },
      }),
    ).toThrow();
  });
  test('orders components numerically and never proposes a downgrade', () => {
    expect(compareSemver('1.10.1', '1.9.20')).toBe(1);
    expect(compareSemver('9.99.99', '10.0.0')).toBe(-1);
    expect(compareSemver(latest, latest)).toBe(0);
    for (const currentVersion of [latest, '2.0.0']) {
      expect(
        evaluateCandidateRelease({ ...release, currentVersion, ignoreCooldown: true }).status,
      ).toBe('up-to-date');
    }
  });
  test('accepts the exact 24-hour boundary and normalizes coupled versions', () => {
    expect(evaluateCandidateRelease(release)).toMatchObject({
      status: 'update-available',
      targetVersion: latest,
      catalog,
      tsrs: '7.1.0',
    });
  });
  test('keeps an immature latest without falling back to a mature update', () => {
    const input = {
      ...release,
      tool: 'pnpm',
      registryDoc: { 'dist-tags': { latest }, time: { [latest]: young, '1.11.0': mature } },
    } as const;
    expect(evaluateCandidateRelease(input)).toMatchObject({
      status: 'cooldown',
      targetVersion: latest,
    });
    expect(evaluateCandidateRelease({ ...input, ignoreCooldown: true }).status).toBe(
      'update-available',
    );
    expect(evaluateCandidateRelease({ ...input, cooldownMinutes: 60 }).status).toBe(
      'update-available',
    );
  });
  test.each<Record<string, string>>([
    {},
    { [latest]: '2026-12-23' },
    { [latest]: '2026-02-30T00:00:00Z' },
    { [latest]: 'invalid' },
  ])('requires valid release timestamps even on override', (time) => {
    expect(() =>
      evaluateCandidateRelease({
        ...release,
        ignoreCooldown: true,
        registryDoc: { ...registryDoc, time },
      }),
    ).toThrow(/publish time/);
  });
  test.each(['vite', 'vitest', 'tsrs'])('requires exact %s', (name) => {
    for (const value of ['', '^1.0.0']) {
      const versions = { [latest]: { dependencies: { ...dependencies, [name]: value } } };
      expect(() =>
        evaluateCandidateRelease({ ...release, registryDoc: { ...registryDoc, versions } }),
      ).toThrow();
    }
  });
  test.each([
    [core, '8.4.5000'],
    ['vitest', '5.1.2'],
    ['tsrs', '7.1.0'],
  ] as const)('checks the exact %s release', (name, version) => {
    const input = { ...release, coupledPackages: { [name]: { time: { [version]: young } } } };
    expect(evaluateCandidateRelease(input).status).toBe('cooldown');
    expect(evaluateCandidateRelease({ ...input, ignoreCooldown: true }).status).toBe(
      'update-available',
    );
    expect(() =>
      evaluateCandidateRelease({ ...release, coupledPackages: { [name]: { time: {} } } }),
    ).toThrow(/publish time/);
  });
});

describe('candidate validation', () => {
  const before = {
    packageManager: 'pnpm@12.30.0',
    devDependencies: { tsrs: '7.0.0' },
    scripts: { prepare: 'vp config' },
  };
  const pinned = { ...before, packageManager: 'pnpm@12.31.0' };
  const synced = { ...before, devDependencies: { tsrs: '7.1.0' } };
  const json = JSON.stringify;
  test('allows the exact package manager or tsrs edit in isolation', () => {
    validatePackageJsonDiff(json(before), json(pinned), 'pnpm', '12.31.0');
    validatePackageJsonDiff(json(before), json(synced), 'vite-plus', latest, '7.1.0');
    validatePackageJsonDiff(json(synced), json(synced), 'vite-plus', latest, '7.1.0');
    expect(() => validatePackageJsonDiff(json(before), json(before), 'pnpm', '12.31.0')).toThrow();
    expect(() =>
      validatePackageJsonDiff(json(before), json(synced), 'vite-plus', latest, '7.0.1'),
    ).toThrow();
  });
  test.each([
    { scripts: { prepare: 'unexpected' } },
    { dependencies: { extra: '1.0.0' } },
    { type: 'commonjs' },
    { devDependencies: { tsrs: '7.1.0', extra: '1.0.0' } },
  ])('rejects extra manifest edits %o', (change) => {
    expect(() =>
      validatePackageJsonDiff(json(before), json({ ...pinned, ...change }), 'pnpm', '12.31.0'),
    ).toThrow();
    expect(() =>
      validatePackageJsonDiff(
        json(before),
        json({ ...synced, ...change }),
        'vite-plus',
        latest,
        '7.1.0',
      ),
    ).toThrow();
  });

  const workspace = 'catalog:\n  vite-plus: 1.11.1\n  vite: old\n  vitest: 5.1.0\n';
  const updated = json({ catalog });
  test('pnpm requires a byte-identical workspace', () => {
    validateWorkspaceYamlDiff(workspace, workspace, 'pnpm');
    for (const change of ['\n', 'minimumReleaseAgeExclude: [pnpm]\n']) {
      expect(() => validateWorkspaceYamlDiff(workspace, workspace + change, 'pnpm')).toThrow();
    }
  });
  test('matches the exact three catalog fields', () => {
    validateWorkspaceYamlDiff(workspace, updated, 'vite-plus', catalog);
    for (const key of ['vite-plus', 'vite', 'vitest', 'extra']) {
      expect(() =>
        validateWorkspaceYamlDiff(
          workspace,
          json({ catalog: { ...catalog, [key]: '2.0.0' } }),
          'vite-plus',
          catalog,
        ),
      ).toThrow();
    }
  });
  test.each([
    'minimumReleaseAgeExclude',
    'allowBuilds',
    'overrides',
    'patchedDependencies',
    'pmOnFail',
  ])('prevents changes to %s', (key) => {
    expect(() =>
      validateWorkspaceYamlDiff(
        workspace,
        json({ catalog, [key]: { extra: true } }),
        'vite-plus',
        catalog,
      ),
    ).toThrow();
  });
  test('limits regular files by tool', () => {
    const files = ['package.json', 'pnpm-lock.yaml'].map((path) => ({ path, mode: '100644' }));
    validateChangedFiles(files, 'pnpm');
    const all = [...files, { path: 'pnpm-workspace.yaml', mode: '100644' }];
    validateChangedFiles(all, 'vite-plus');
    expect(() => validateChangedFiles(all, 'pnpm')).toThrow();
  });
  test.each([
    ['package.json', '120000'],
    ['pnpm-lock.yaml', '100755'],
    ['package.json', '000000'],
    ['.github/workflows/ci.yml', '100644'],
    ['dir/package.json', '100644'],
  ])('rejects %s with mode %s', (path, mode) => {
    expect(() => validateChangedFiles([{ path, mode }], 'vite-plus')).toThrow();
  });
});

describe('branch ownership and lifecycle', () => {
  const open = {
    hasOpenPr: true,
    existingPrTarget: latest,
    currentMainVersion: '1.11.0',
    candidateStatus: 'update-available',
    candidateTarget: latest,
    hasHumanCommits: false,
    hasFileChanges: false,
    isConflicting: false,
  } as const;
  test.each([
    [{ hasOpenPr: false, hasFileChanges: true }, 'create'],
    [{ hasFileChanges: true }, 'refresh'],
    [{ isConflicting: true }, 'refresh'],
    [{}, 'noop'],
    [{ candidateStatus: 'up-to-date' }, 'noop'],
    [{ existingPrTarget: '2.0.0', hasFileChanges: true }, 'noop'],
    [{ candidateStatus: 'cooldown' }, 'cooldown-skip'],
    [{ currentMainVersion: latest, candidateStatus: 'up-to-date' }, 'close-obsolete-pr'],
    [{ currentMainVersion: '2.0.0', candidateStatus: 'cooldown' }, 'close-obsolete-pr'],
    [{ hasHumanCommits: true, hasFileChanges: true }, 'skip-human-commits'],
    [{ hasHumanCommits: true, currentMainVersion: latest }, 'skip-human-commits'],
    [{ hasHumanCommits: true, hasOpenPr: false }, 'skip-human-commits'],
  ] as const)('handles %o as %s', (change, expected) => {
    expect(decideBranchAction({ ...open, ...change })).toBe(expected);
  });
});

describe('review and failure reports', () => {
  test.each(['pnpm', 'vite-plus'] as const)('formats a conventional %s title', (tool) => {
    expect(BRANCH_BY_TOOL[tool]).toBe(`chore/update-${tool}`);
    expect(formatPrTitle(tool, latest)).toBe(`chore(tooling): upgrade ${tool} to 1.12.0`);
    expect(() => formatPrTitle(tool, '1.2.' + '3'.repeat(72))).toThrow();
  });
  test('lists changed tools and only stable releases in the update interval', () => {
    const body = renderPrBody({
      tool: 'vite-plus',
      currentVersion: '1.10.0',
      targetVersion: latest,
      toolchainBefore: { vite: '8.4.4', vitest: '5.1.2' },
      toolchainAfter: { vite: '8.4.5', vitest: '5.1.2' },
      releases: ['v1.13.0', 'v1.12.0', 'v1.11.0-beta.1', 'v1.11.0', 'v1.10.0'].map((tag_name) => ({
        tag_name,
        body: '## Changes\n\n- Improve builds',
      })),
    });
    expect(body).toContain('| vite-plus | 1.10.0 | 1.12.0 |');
    expect(body).toContain('| vite | 8.4.4 | 8.4.5 |');
    expect(body).not.toContain('vitest');
    expect(body).toContain('https://github.com/voidzero-dev/vite-plus/releases/tag/v1.12.0');
    expect(body).toContain('v1.11.0) Improve builds');
    expect(body).not.toMatch(/tag\/v1\.10|beta|v1\.13/);
    expect(body).toContain('git pull --ff-only && vp install --frozen-lockfile');
    expect(
      renderPrBody({
        tool: 'pnpm',
        currentVersion: '12.30.0',
        targetVersion: '12.31.0',
        releases: [],
      }),
    ).toContain('https://github.com/pnpm/pnpm/releases/tag/v12.31.0');
  });
  test('updates the same report without appending failure history', () => {
    const input = {
      tool: 'pnpm',
      targetVersion: '12.31.0',
      stage: 'candidate',
      firstFailedAt: mature,
      lastFailedAt: young,
      runUrl: 'https://example.org/run',
      artifactName: 'diagnostics-pnpm-1',
      summary: 'Install failed.',
    } as const;
    const body = renderFailureIssueBody(input);
    expect(renderFailureIssueBody(input)).toBe(body);
    for (const value of Object.values(input)) expect(body).toContain(value);
  });
});
