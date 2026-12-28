import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  parseWorkspacePins,
  verifyReleasePins,
  type PackagePinDeclarations,
  type ReleasePinCheckInput,
} from '../../scripts/verify-release-pins';
import { projectRoot } from '../support/build-fixture';

const validWorkspaceYaml = `packages:
  - '.'
pmOnFail: ignore
catalog:
  vite: npm:@voidzero-dev/vite-plus-core@8.4.2000
  vite-plus: 1.10.0
  vitest: 5.1.2
`;

const validPackageJson: PackagePinDeclarations = {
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
    },
  };
}

describe('parseWorkspacePins', () => {
  test('parses single-source workspace policy and catalog vite-plus pin', () => {
    expect(parseWorkspacePins(validWorkspaceYaml)).toEqual({
      hasNodeVersion: false,
      hasRuntimeOnFail: false,
      pmOnFail: 'ignore',
      vitePlusCatalogVersion: '1.10.0',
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
      vitePlusCatalogVersion: '1.10.0',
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
      },
      actual: {
        node: '26.15.0',
        pnpm: '11.29.1',
        vitePlus: '1.10.0',
      },
    });
  });

  test.each([
    'pmOnFail: ignore\ncatalog: {vite-plus: 1.10.0}',
    validWorkspaceYaml.replace('1.10.0', '"1.10.0" # pinned'),
  ])('accepts equivalent workspace YAML: %s', (workspaceYaml) => {
    expect(verifyReleasePins(makeInput({ workspaceYaml })).errors).toEqual([]);
  });

  test.each([
    validWorkspaceYaml + '"nodeVersion": null',
    validWorkspaceYaml + "'runtimeOnFail': false",
    validWorkspaceYaml + 'pmOnFail: ignore',
    validWorkspaceYaml + 'broken: [',
    validWorkspaceYaml.replace('1.10.0', '1.10.0\n    || 1.10.1'),
    validWorkspaceYaml.replace('1.10.0', '[1.10.0]'),
    validWorkspaceYaml.replace('1.10.0', '1.10.0\n  vite-plus: 1.10.0'),
    'pmOnFail: ignore\ncatalog: []',
    '[]',
  ])('rejects invalid workspace policy or YAML: %s', (workspaceYaml) => {
    const result = verifyReleasePins(makeInput({ workspaceYaml }));
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('pnpm-workspace.yaml');
  });

  test('fails on Node.js runtime version mismatch', () => {
    const result = verifyReleasePins(
      makeInput({
        actual: {
          nodeVersion: 'v24.22.2',
          pnpmVersion: '11.29.1',
          vitePlusVersion: '1.10.0',
        },
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(['Node.js version mismatch: expected 26.15.0, running 24.22.2']);
  });

  test('fails on pnpm version mismatch', () => {
    const result = verifyReleasePins(
      makeInput({
        actual: {
          nodeVersion: '26.15.0',
          pnpmVersion: '11.28.0',
          vitePlusVersion: '1.10.0',
        },
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(['pnpm version mismatch: expected 11.29.1, running 11.28.0']);
  });

  test('fails on vite-plus version mismatch', () => {
    const result = verifyReleasePins(
      makeInput({
        actual: {
          nodeVersion: '26.15.0',
          pnpmVersion: '11.29.1',
          vitePlusVersion: '1.9.9',
        },
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(['vite-plus version mismatch: expected 1.10.0, installed 1.9.9']);
  });

  test('fails when pnpm-workspace.yaml duplicates nodeVersion or runtimeOnFail or drops pmOnFail', () => {
    const result = verifyReleasePins(
      makeInput({
        workspaceYaml: `packages:
  - '.'
nodeVersion: 26.15.0
runtimeOnFail: ignore
pmOnFail: error
catalog:
  vite-plus: 1.10.0
`,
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

  test('matches the live repository package.json and pnpm-workspace.yaml configuration', () => {
    const packageJson = JSON.parse(
      readFileSync(join(projectRoot, 'package.json'), 'utf8'),
    ) as PackagePinDeclarations;
    const workspaceYaml = readFileSync(join(projectRoot, 'pnpm-workspace.yaml'), 'utf8');
    const workspace = parseWorkspacePins(workspaceYaml);

    expect(workspace.hasNodeVersion).toBe(false);
    expect(workspace.hasRuntimeOnFail).toBe(false);
    expect(workspace.pmOnFail).toBe('ignore');
    expect(workspace.vitePlusCatalogVersion).toMatch(/^\d+\.\d+\.\d+$/u);

    const declaredNode = packageJson.devEngines?.runtime?.version as string;
    const declaredPnpm = (packageJson.packageManager as string).replace(/^pnpm@/, '');
    const result = verifyReleasePins({
      packageJson,
      workspaceYaml,
      actual: {
        nodeVersion: `v${declaredNode}`,
        pnpmVersion: declaredPnpm,
        vitePlusVersion: workspace.vitePlusCatalogVersion!,
      },
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });
});
