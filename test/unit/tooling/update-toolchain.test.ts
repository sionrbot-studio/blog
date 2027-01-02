import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { checkCommitHeader } from '../../../scripts/check-commit-msg.ts';
import { describe, expect, test } from 'vite-plus/test';
import {
  BRANCH_BY_TOOL,
  ISSUE_TITLE_BY_TOOL,
  comparePins,
  pinsSatisfiedBy,
  evaluateMultiPackageRelease,
  parseFailureIssueTarget,
  isFailureIssueResolvedByPins,
  compareSemver,
  decideBranchAction,
  evaluateCandidateRelease,
  evaluateNodeRelease,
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
const coupledPackages = {
  [core]: { time: { '8.4.5000': mature } },
  vitest: { time: { '5.1.2': mature } },
  tsrs: { time: { '7.1.0': mature } },
};
const release = {
  tool: 'vite-plus',
  currentVersion: '1.10.0',
  registryDoc,
  nowMs,
  coupledPackages,
} as const;
const web = '@e2e-dev/web';
const decision = '@e2e-dev/decision';
const e2ePins = { e2e: '0.26.1', [web]: '0.17.2', [decision]: '0.3.4' };
const webUpgrade = { ...e2ePins, [web]: '0.18.0' };
const decisionUpgrade = { ...e2ePins, [decision]: '0.4.0' };

test('the updater loads before vp install with only node: static imports', () => {
  const file = 'scripts/update-toolchain.ts';
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier;
      if (specifier) expect(specifier.getText(source)).toMatch(/^['"]node:/);
    }
  }
});

describe('Node.js LTS releases', () => {
  const currentVersion = '26.15.0';
  const entry = { version: 'v27.10.0', lts: 'Example', date: '2026-12-23' };
  const input = { currentVersion, indexEntries: [entry], nowMs };
  const excluded = [
    { ...entry, version: 'v29.0.0-alpha.1' },
    { ...entry, version: 'v30.0.0', lts: false as const },
    { ...entry, version: 'v31.0.0', lts: '' },
  ];
  test.each(['27.10.0', '28.0.0'])(
    'selects %s by version regardless of order or major parity',
    (targetVersion) => {
      const indexEntries = [
        ...excluded,
        { ...entry, version: 'v27.9.0' },
        { ...entry, version: 'v' + targetVersion },
        { ...entry, version: '26.15.1' },
      ];
      expect(evaluateNodeRelease({ ...input, indexEntries, releasePublishedAt: mature })).toEqual({
        tool: 'node',
        currentVersion,
        targetVersion,
        currentPins: { node: currentVersion },
        targetPins: { node: targetVersion },
        status: 'update-available',
      });
    },
  );
  test('rejects an index with no stable LTS release and never downgrades', () => {
    expect(() => evaluateNodeRelease({ ...input, indexEntries: excluded })).toThrow(/LTS/);
    for (const version of ['27.10.0', '28.0.0'])
      expect(
        evaluateNodeRelease({ ...input, currentVersion: version, ignoreCooldown: true }).status,
      ).toBe('up-to-date');
  });
  test('uses the GitHub release time or the final second of the UTC release day', () => {
    expect(
      evaluateNodeRelease({ ...input, releasePublishedAt: '2026-12-23T00:00:00Z' }).status,
    ).toBe('update-available');
    expect(evaluateNodeRelease({ ...input, releasePublishedAt: young }).status).toBe('cooldown');
    const boundary = Date.parse('2026-12-24T23:59:59.000Z');
    expect(evaluateNodeRelease({ ...input, nowMs: boundary - 1 }).status).toBe('cooldown');
    expect(evaluateNodeRelease({ ...input, nowMs: boundary }).status).toBe('update-available');
    expect(evaluateNodeRelease({ ...input, ignoreCooldown: true }).status).toBe('update-available');
  });
  test.each(['2026-02-29', '2026-04-31', '2026-13-01', '2026-1-01', '2026-10-01T00:00:00Z', ''])(
    'rejects invalid fallback date %s even on override',
    (date) => {
      expect(() =>
        evaluateNodeRelease({ ...input, indexEntries: [{ ...entry, date }], ignoreCooldown: true }),
      ).toThrow();
    },
  );
  test.each(['invalid', '2026-02-30T00:00:00Z', '2026-12-23'])(
    'rejects invalid GitHub time %s even on override',
    (releasePublishedAt) => {
      expect(() =>
        evaluateNodeRelease({ ...input, releasePublishedAt, ignoreCooldown: true }),
      ).toThrow(/publish time/);
    },
  );
});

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
      currentPins: { 'vite-plus': '1.10.0' },
      targetPins: { 'vite-plus': latest },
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
    const input = {
      ...release,
      coupledPackages: { ...coupledPackages, [name]: { time: { [version]: young } } },
    };
    expect(evaluateCandidateRelease(input).status).toBe('cooldown');
    expect(evaluateCandidateRelease({ ...input, ignoreCooldown: true }).status).toBe(
      'update-available',
    );
    expect(() =>
      evaluateCandidateRelease({
        ...release,
        coupledPackages: { ...coupledPackages, [name]: { time: {} } },
      }),
    ).toThrow(/publish time/);
  });
});

describe('package pin sets', () => {
  test('orders each member numerically and rejects incomparable sets', () => {
    expect(comparePins({ pnpm: '1.9.0' }, { pnpm: '1.10.0' })).toBe('upgrade');
    expect(comparePins(e2ePins, e2ePins)).toBe('equal');
    expect(comparePins(webUpgrade, e2ePins)).toBe('downgrade');
    expect(comparePins(webUpgrade, decisionUpgrade)).toBe('mixed');
    expect(pinsSatisfiedBy(e2ePins, webUpgrade)).toBe(true);
    expect(pinsSatisfiedBy(webUpgrade, decisionUpgrade)).toBe(false);
    expect(() => comparePins(e2ePins, { e2e: latest })).toThrow();
    expect(() => comparePins({ pnpm: latest }, { cf: latest })).toThrow();
    expect(() => comparePins({}, {})).toThrow();
  });

  const doc = (version: string, published = mature) => ({
    'dist-tags': { latest: version },
    time: { [version]: published },
  });
  const registryDocs = {
    e2e: doc(e2ePins.e2e, young),
    [web]: doc(e2ePins[web]),
    [decision]: doc(e2ePins[decision]),
  };
  const input = { nowMs, currentPins: e2ePins, registryDocs };
  test.each([webUpgrade, decisionUpgrade])('allows a single changed package %o', (targetPins) => {
    const docs = {
      ...registryDocs,
      [web]: doc(targetPins[web]),
      [decision]: doc(targetPins[decision]),
    };
    expect(evaluateMultiPackageRelease({ ...input, registryDocs: docs })).toMatchObject({
      currentPins: e2ePins,
      targetPins,
      status: 'update-available',
    });
  });

  test('uses the newest upgraded member and blocks mixed downgrades even on override', () => {
    expect(evaluateMultiPackageRelease(input).status).toBe('up-to-date');
    const update = {
      ...input,
      registryDocs: {
        ...registryDocs,
        [web]: doc(webUpgrade[web]),
        [decision]: doc(decisionUpgrade[decision], young),
      },
    };
    expect(evaluateMultiPackageRelease(update).status).toBe('cooldown');
    expect(evaluateMultiPackageRelease({ ...update, ignoreCooldown: true }).status).toBe(
      'update-available',
    );
    expect(
      evaluateMultiPackageRelease({
        ...update,
        currentPins: { ...e2ePins, e2e: '0.27.0' },
        ignoreCooldown: true,
      }).status,
    ).toBe('up-to-date');
  });

  test('validates even unchanged members and coupled publish times on override', () => {
    for (const bad of [doc('1.0.0-beta.1'), doc(e2ePins.e2e, '2026-12-23'), undefined]) {
      expect(() =>
        evaluateMultiPackageRelease({
          ...input,
          ignoreCooldown: true,
          registryDocs: {
            [web]: doc(webUpgrade[web]),
            [decision]: registryDocs[decision],
            ...(bad && { e2e: bad }),
          },
        }),
      ).toThrow();
    }
    expect(() =>
      evaluateCandidateRelease({ ...release, coupledPackages: {}, ignoreCooldown: true }),
    ).toThrow(/metadata/);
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
  test.each(['pnpm', 'node', 'cf', 'e2e'] as const)(
    '%s requires a byte-identical workspace',
    (tool) => {
      validateWorkspaceYamlDiff(workspace, workspace, tool);
      for (const change of ['\n', 'minimumReleaseAgeExclude: [pnpm]\n']) {
        expect(() => validateWorkspaceYamlDiff(workspace, workspace + change, tool)).toThrow();
      }
    },
  );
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
  test('Node can change only the runtime version and must keep engine enforcement', () => {
    const runtime = { name: 'node', version: '26.15.0', onFail: 'error' };
    const manifest = { ...before, engines: { node: '>=26' }, devEngines: { runtime } };
    const target = '26.15.1';
    const upgrade = { ...manifest, devEngines: { runtime: { ...runtime, version: target } } };
    validatePackageJsonDiff(json(manifest), json(upgrade), 'node', target);
    for (const change of [
      { engines: { node: '*' } },
      { devEngines: { runtime: { ...upgrade.devEngines.runtime, name: 'other' } } },
      { devEngines: { runtime: { ...upgrade.devEngines.runtime, onFail: 'warn' } } },
      { devEngines: manifest.devEngines },
    ])
      expect(() =>
        validatePackageJsonDiff(json(manifest), json({ ...upgrade, ...change }), 'node', {
          node: target,
        }),
      ).toThrow();
  });
  test('cf and E2E require their complete exact pin set and preserve all other dependencies', () => {
    const devDependencies = { ...before.devDependencies, cf: '1.1.0', ...e2ePins };
    const manifest = json({ ...before, devDependencies });
    const after = (pins: Record<string, string>) =>
      json({ ...before, devDependencies: { ...devDependencies, ...pins } });
    const suite = { ...webUpgrade, e2e: '0.27.0', [decision]: '0.4.0' };
    validatePackageJsonDiff(manifest, after({ cf: '1.4.0' }), 'cf', '1.4.0');
    validatePackageJsonDiff(manifest, after(suite), 'e2e', suite);
    validatePackageJsonDiff(manifest, after(webUpgrade), 'e2e', webUpgrade);
    expect(() =>
      validatePackageJsonDiff(manifest, after({ ...suite, cf: '1.4.0' }), 'cf', '1.4.0'),
    ).toThrow();
    expect(() =>
      validatePackageJsonDiff(manifest, after({ ...suite, cf: '1.4.0' }), 'e2e', suite),
    ).toThrow();
    expect(() =>
      validatePackageJsonDiff(manifest, after(webUpgrade), 'e2e', { [web]: webUpgrade[web] }),
    ).toThrow();
    for (const [name, version] of Object.entries(suite)) {
      const bad = { ...suite, [name]: '^' + version };
      expect(() => validatePackageJsonDiff(manifest, after(bad), 'e2e', suite)).toThrow();
      expect(() => validatePackageJsonDiff(manifest, after(bad), 'e2e', bad)).toThrow();
    }
  });
  test('limits regular files by tool', () => {
    const manifest = { path: 'package.json', mode: '100644' };
    const lock = { path: 'pnpm-lock.yaml', mode: '100644' };
    const workspaceFile = { path: 'pnpm-workspace.yaml', mode: '100644' };
    validateChangedFiles([manifest], 'node');
    for (const file of [lock, workspaceFile])
      expect(() => validateChangedFiles([manifest, file], 'node')).toThrow();
    for (const tool of ['pnpm', 'cf', 'e2e'] as const) {
      validateChangedFiles([manifest, lock], tool);
      expect(() => validateChangedFiles([workspaceFile], tool)).toThrow();
    }
    validateChangedFiles([manifest, lock, workspaceFile], 'vite-plus');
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
    existingPrPins: { pnpm: latest },
    currentMainPins: { pnpm: '1.11.0' },
    candidateStatus: 'update-available',
    candidateTargetPins: { pnpm: latest },
    hasHumanCommits: false,
    hasFileChanges: false,
    isConflicting: false,
  } as const;
  test('refreshes a satisfied bot PR in place for a newer eligible release', () => {
    const obsolete = {
      ...open,
      currentMainPins: { pnpm: latest },
      candidateTargetPins: { pnpm: '1.13.0' },
    };
    expect(decideBranchAction(obsolete)).toBe('refresh');
    expect(decideBranchAction({ ...obsolete, candidateStatus: 'cooldown' })).toBe(
      'close-obsolete-pr',
    );
    expect(decideBranchAction({ ...obsolete, hasHumanCommits: true })).toBe('skip-human-commits');
  });

  test('protects every existing PR member while allowing additional upgrades', () => {
    const partial = {
      ...open,
      currentMainPins: e2ePins,
      existingPrPins: webUpgrade,
      candidateTargetPins: decisionUpgrade,
      hasFileChanges: true,
    };
    expect(decideBranchAction(partial)).toBe('noop');
    expect(decideBranchAction({ ...partial, candidateStatus: 'cooldown' })).toBe('noop');
    expect(
      decideBranchAction({
        ...partial,
        candidateTargetPins: { ...decisionUpgrade, [web]: webUpgrade[web] },
      }),
    ).toBe('refresh');
    expect(decideBranchAction({ ...partial, currentMainPins: webUpgrade })).toBe(
      'close-obsolete-pr',
    );
  });

  test.each([
    [{ hasOpenPr: false, hasFileChanges: true }, 'create'],
    [{ hasFileChanges: true }, 'refresh'],
    [{ isConflicting: true }, 'refresh'],
    [{}, 'noop'],
    [{ candidateStatus: 'up-to-date' }, 'noop'],
    [{ existingPrPins: { pnpm: '2.0.0' }, hasFileChanges: true }, 'noop'],
    [{ candidateStatus: 'cooldown' }, 'cooldown-skip'],
    [{ currentMainPins: { pnpm: latest }, candidateStatus: 'up-to-date' }, 'close-obsolete-pr'],
    [{ currentMainPins: { pnpm: '2.0.0' }, candidateStatus: 'cooldown' }, 'close-obsolete-pr'],
    [{ hasHumanCommits: true, hasFileChanges: true }, 'skip-human-commits'],
    [{ hasHumanCommits: true, currentMainPins: { pnpm: latest } }, 'skip-human-commits'],
    [{ hasHumanCommits: true, hasOpenPr: false }, 'skip-human-commits'],
  ] as const)('handles %o as %s', (change, expected) => {
    expect(decideBranchAction({ ...open, ...change })).toBe(expected);
  });
});

describe('review and failure reports', () => {
  test.each(['pnpm', 'vite-plus', 'node', 'cf'] as const)(
    'formats a conventional %s title',
    (tool) => {
      expect(BRANCH_BY_TOOL[tool]).toBe(`chore/update-${tool}`);
      const title = formatPrTitle(tool, { [tool]: latest });
      expect(checkCommitHeader(title, 'pr').ok).toBe(true);
      expect(title.length).toBeLessThanOrEqual(72);
      expect(title).toBe(formatPrTitle(tool, latest));
      expect(title).toBe(`chore(tooling): upgrade ${tool} to 1.12.0`);
      expect(() => formatPrTitle(tool, '1.2.' + '3'.repeat(72))).toThrow();
    },
  );
  test.each([
    [webUpgrade, 'upgrade @e2e-dev/web to 0.18.0'],
    [decisionUpgrade, 'upgrade @e2e-dev/decision to 0.4.0'],
    [{ ...webUpgrade, e2e: '0.27.0' }, 'upgrade e2e suite (e2e 0.27.0, web 0.18.0)'],
    [{ ...webUpgrade, e2e: '0.27.0', [decision]: '0.4.0' }, 'upgrade e2e suite'],
  ] as const)('summarizes only changed E2E packages %o', (pins, subject) => {
    const title = formatPrTitle('e2e', pins, e2ePins);
    expect(title).toBe(`chore(tooling): ${subject}`);
    expect(title.length).toBeLessThanOrEqual(72);
    expect(checkCommitHeader(title, 'pr').ok).toBe(true);
  });
  test('explains browser and live AI verification only for affected E2E changes', () => {
    const input = {
      tool: 'e2e',
      currentPins: e2ePins,
      targetPins: webUpgrade,
      releases: [],
      playwrightBefore: '1.60.0',
    } as const;
    const body = renderPrBody({
      ...input,
      releases: [],
      targetPins: { ...webUpgrade, [decision]: '0.4.0' },
      playwrightAfter: '1.61.0',
    });
    for (const text of [
      '| playwright-core | 1.60.0 | 1.61.0 |',
      'vp exec e2e-web install',
      'review visual snapshots manually',
      'update-snapshots.yml',
      'Linux',
      'macOS',
      'do not make live AI model calls',
      'e2e-ai.yml',
    ])
      expect(body).toContain(text);
    expect(
      renderPrBody({ ...input, releases: [], playwrightAfter: input.playwrightBefore }),
    ).not.toMatch(/playwright-core|e2e-web install|e2e-ai/);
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
  test.each([
    ['node', 'nodejs/node', 'v'],
    ['cf', 'cloudflare/cf', 'cf@'],
    ['pnpm', 'pnpm/pnpm', 'v'],
  ] as const)('renders %s release tags and escapes upstream mentions', (tool, repo, prefix) => {
    const body = renderPrBody({
      tool,
      currentPins: { [tool]: '1.10.0' },
      targetPins: { [tool]: latest },
      releases: [
        { tag_name: prefix + '1.11.0', body: '- Thanks @someone' },
        { tag_name: '1.11.1', body: 'wrong tag' },
      ],
    });
    expect(body).toContain(`https://github.com/${repo}/releases/tag/${prefix}${latest}`);
    expect(body).toContain(`${prefix}1.11.0) Thanks @\u200bsomeone`);
    expect(body).not.toContain('wrong tag');
  });

  test('groups E2E highlights by exact package and its own update interval', () => {
    const releases = [
      'e2e@0.27.0',
      'e2e@0.26.1',
      'v0.27.0',
      web + '@0.17.2',
      web + '@0.18.0',
      web + '@0.18.1',
      decision + '@0.4.0',
    ].map((tag_name) => ({ tag_name, body: 'Update' }));
    const body = renderPrBody({
      tool: 'e2e',
      currentPins: e2ePins,
      targetPins: { ...webUpgrade, e2e: '0.27.0', [decision]: '0.4.0' },
      releases,
    });
    for (const tag of ['e2e@0.27.0', web + '@0.18.0', decision + '@0.4.0']) {
      expect(body).toContain(`e2e-inc/e2e/releases/tag/${tag}) Update`);
    }
    expect(body).not.toMatch(/0\.26\.1\)|v0\.27|0\.17\.2\)|0\.18\.1/);
    const partial = renderPrBody({
      tool: 'e2e',
      currentPins: e2ePins,
      targetPins: webUpgrade,
      releases,
    });
    expect(partial).toContain('| @e2e-dev/web | 0.17.2 | 0.18.0 |');
    expect(partial).not.toMatch(/decision|e2e@|\| e2e \|/);
  });

  test('keeps fixed failure titles independent of the active tools', () => {
    expect(Object.keys(BRANCH_BY_TOOL)).toEqual(['pnpm', 'vite-plus', 'node', 'cf', 'e2e']);
    expect(ISSUE_TITLE_BY_TOOL).toEqual({
      pnpm: 'Toolchain update failed: pnpm',
      'vite-plus': 'Toolchain update failed: Vite+',
      node: 'Toolchain update failed: Node.js',
      cf: 'Toolchain update failed: Cloudflare CLI',
      e2e: 'Toolchain update failed: E2E',
    });
  });

  test('orders target metadata deterministically and requires every failed pin', () => {
    const input = {
      tool: 'e2e',
      stage: 'publish',
      firstFailedAt: mature,
      lastFailedAt: young,
      runUrl: 'run',
      summary: 'Error @9.0.0',
      targetPins: webUpgrade,
    } as const;
    const body = renderFailureIssueBody(input);
    expect(body).toContain(
      '<!-- toolchain-target-pins:{"@e2e-dev/decision":"0.3.4","@e2e-dev/web":"0.18.0","e2e":"0.26.1"} -->',
    );
    expect(body).toContain('Error @\u200b9.0.0');
    expect(
      renderFailureIssueBody({ ...input, targetPins: null, summary: '@alice @bob' }),
    ).toContain('@\u200balice @\u200bbob');
    const target = parseFailureIssueTarget(body, 'e2e');
    expect(target).toEqual(webUpgrade);
    expect(parseFailureIssueTarget(body, 'pnpm')).toBeNull();
    expect(isFailureIssueResolvedByPins(target, decisionUpgrade)).toBe(false);
    expect(isFailureIssueResolvedByPins(target, { ...webUpgrade, e2e: '0.27.0' })).toBe(true);
    expect(isFailureIssueResolvedByPins(target, { e2e: '0.27.0' })).toBe(false);
    expect(parseFailureIssueTarget('Failed for `vite-plus@1.12.0`.', 'vite-plus')).toEqual({
      'vite-plus': latest,
    });
    expect(
      parseFailureIssueTarget('<!-- toolchain-target-pins:bad --> pnpm@1.2.3', 'pnpm'),
    ).toBeNull();
    expect(parseFailureIssueTarget(null)).toBeNull();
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
    expect(parseFailureIssueTarget(body)).toEqual({ pnpm: '12.31.0' });
    for (const value of Object.values(input)) expect(body).toContain(value);
  });
});
