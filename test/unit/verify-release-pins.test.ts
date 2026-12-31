import { describe, expect, test } from 'vite-plus/test';
import {
  parseWorkspacePins,
  verifyReleasePins,
  type PackagePinDeclarations,
  type ReleasePinCheckInput,
} from '../../scripts/verify-release-pins';

const validWorkspaceYaml = `packages:
  - '.'
pmOnFail: ignore
catalog:
  vite: npm:@voidzero-dev/vite-plus-core@8.4.2000
  vite-plus: 1.10.0
  vitest: 5.1.2
`;

const validPackageJson: PackagePinDeclarations = {
  devDependencies: { tsrs: '7.1.0' },
  devEngines: {
    runtime: {
      name: 'node',
      version: '26.15.0',
      onFail: 'error',
    },
  },
  packageManager: 'pnpm@11.29.1',
};

function makeInput(overrides: Partial<ReleasePinCheckInput> = {}): ReleasePinCheckInput {
  return {
    packageJson: overrides.packageJson ?? validPackageJson,
    workspaceYaml: overrides.workspaceYaml ?? validWorkspaceYaml,
    actual: overrides.actual ?? {
      nodeVersion: 'v26.15.0',
      pnpmVersion: '11.29.1',
      vitePlusVersion: '1.10.0',
      vitePlusDependencies: {
        vite: 'npm:@voidzero-dev/vite-plus-core@8.4.2000',
        vitest: '5.1.2',
        tsrs: '=7.1.0',
      },
      tsrsVersion: '7.1.0',
    },
  };
}

describe('parseWorkspacePins', () => {
  test('parses single-source workspace policy and Vite+ catalog pins', () => {
    expect(parseWorkspacePins(validWorkspaceYaml)).toEqual({
      hasNodeVersion: false,
      hasRuntimeOnFail: false,
      pmOnFail: 'ignore',
      viteCatalogSpec: 'npm:@voidzero-dev/vite-plus-core@8.4.2000',
      vitePlusCatalogVersion: '1.10.0',
      vitestCatalogVersion: '5.1.2',
    });
  });

  test('detects duplicate nodeVersion, runtimeOnFail, comments, and quoted scalars', () => {
    const parsed = parseWorkspacePins(`packages:
  - '.'
nodeVersion: 26.15.0
runtimeOnFail: ignore # redundant
pmOnFail: 'ignore'
catalog:
  'vite-plus': "1.10.0"
`);
    expect(parsed).toEqual({
      hasNodeVersion: true,
      hasRuntimeOnFail: true,
      pmOnFail: 'ignore',
      viteCatalogSpec: null,
      vitePlusCatalogVersion: '1.10.0',
      vitestCatalogVersion: null,
    });
  });
});

describe('verifyReleasePins', () => {
  test('passes when declarations, workspace policy, and live runtime versions all match', () => {
    const result = verifyReleasePins(makeInput());
    expect(result).toEqual({
      ok: true,
      errors: [],
      declared: {
        node: '26.15.0',
        pnpm: '11.29.1',
        vitePlus: '1.10.0',
        tsrs: '7.1.0',
      },
      actual: {
        node: '26.15.0',
        pnpm: '11.29.1',
        vitePlus: '1.10.0',
        tsrs: '7.1.0',
      },
    });
  });

  test.each([
    validWorkspaceYaml + 'broken: [',
    validWorkspaceYaml.replace('1.10.0', '[1.10.0]'),
    '[]',
  ])('rejects invalid workspace policy or YAML: %s', (workspaceYaml) => {
    const result = verifyReleasePins(makeInput({ workspaceYaml }));
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('pnpm-workspace.yaml');
  });

  test.each([
    ['nodeVersion', 'v24.22.2', 'Node.js version mismatch: expected 26.15.0, running 24.22.2'],
    ['pnpmVersion', '11.28.0', 'pnpm version mismatch: expected 11.29.1, running 11.28.0'],
    ['vitePlusVersion', '1.9.9', 'vite-plus version mismatch: expected 1.10.0, installed 1.9.9'],
    ['tsrsVersion', '7.0.0', 'tsrs version mismatch: expected 7.1.0, installed 7.0.0'],
  ] as const)('fails on %s mismatch', (key, version, error) => {
    const input = makeInput();
    input.actual[key] = version;
    const result = verifyReleasePins(input);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([error]);
  });

  test.each([
    ['8.4.2000', '8.4.3000', 'catalog.vite must match vite-plus dependencies.vite'],
    ['5.1.2', '5.1.3', 'catalog.vitest must match vite-plus dependencies.vitest'],
    ['5.1.2', '^5.1.2', 'catalog.vitest must pin an exact version'],
  ])('rejects catalog drift from %s to %s', (from, to, error) => {
    const workspaceYaml = validWorkspaceYaml.replace(from, to);
    const result = verifyReleasePins(makeInput({ workspaceYaml }));
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([expect.stringContaining(error)]);
  });

  test.each([
    ['^7.1.0', 'devDependencies.tsrs must pin an exact version'],
    ['7.0.0', 'devDependencies.tsrs must match vite-plus dependencies.tsrs'],
  ])('rejects an invalid direct tsrs pin %s', (tsrs, error) => {
    const packageJson = { ...validPackageJson, devDependencies: { tsrs } };
    const result = verifyReleasePins(makeInput({ packageJson }));
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([expect.stringContaining(error)]);
  });

  test('accepts exact vite-plus dependency versions with or without a leading =', () => {
    const input = makeInput();
    input.actual.vitePlusDependencies.vitest = '=5.1.2';
    input.actual.vitePlusDependencies.tsrs = '7.1.0';
    expect(verifyReleasePins(input).ok).toBe(true);
  });

  test.each([
    ['tsrs', '^7.1.0'],
    ['tsrs', ''],
    ['vitest', '~5.1.2'],
    ['vitest', ''],
  ] as const)('rejects non-exact vite-plus dependencies.%s (%s)', (name, spec) => {
    const input = makeInput();
    input.actual.vitePlusDependencies[name] = spec;
    const result = verifyReleasePins(input);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      expect.stringContaining(`vite-plus dependencies.${name} must pin an exact version`),
    ]);
  });

  test('fails when pnpm-workspace.yaml duplicates nodeVersion or runtimeOnFail or drops pmOnFail', () => {
    const result = verifyReleasePins(
      makeInput({
        workspaceYaml: validWorkspaceYaml.replace(
          'pmOnFail: ignore',
          'nodeVersion: 26.15.0\nruntimeOnFail: ignore\npmOnFail: error',
        ),
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      'pnpm-workspace.yaml must not declare duplicate nodeVersion (package.json devEngines.runtime is the single source of truth)',
      'pnpm-workspace.yaml must not declare runtimeOnFail (package.json devEngines.runtime.onFail is the single source of truth; pnpm 11 syncs workspace runtimeOnFail over package.json during install)',
      'pnpm-workspace.yaml pmOnFail must be "ignore" (got "error")',
    ]);
  });

  test('fails when package.json devEngines.runtime.onFail is not "error" or pins are non-exact', () => {
    const result = verifyReleasePins(
      makeInput({
        packageJson: {
          ...validPackageJson,
          devEngines: {
            runtime: {
              name: 'node',
              version: '^26.15.0',
              onFail: 'ignore',
            },
          },
          packageManager: 'pnpm@^11.29.1',
        },
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      'package.json devEngines.runtime.version must be an exact version (got "^26.15.0")',
      'package.json devEngines.runtime.onFail must be "error" (got "ignore")',
      'package.json packageManager must pin an exact pnpm version (got "pnpm@^11.29.1")',
    ]);
  });
});
