import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { resolveLockedPlaywrightVersion } from '../../scripts/verify-ci-browsers.ts';
import { projectRoot } from '../support/build-fixture.ts';

function readRepoFile(relativePath: string): string {
  return readFileSync(join(projectRoot, relativePath), 'utf8');
}

const browserWorkflows = [
  '.github/workflows/ci.yml',
  '.github/workflows/release.yml',
  '.github/workflows/e2e-ai.yml',
  '.github/workflows/update-snapshots.yml',
] as const;

describe('Host-native Playwright browser setup stays locked and container-free', () => {
  test('lockfile resolves a semver playwright-core version and obsolete container/cache files are removed', () => {
    const lockedVersion = resolveLockedPlaywrightVersion(readRepoFile('pnpm-lock.yaml'));
    expect(lockedVersion).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(existsSync(join(projectRoot, 'scripts/ci-playwright-images.py'))).toBe(false);
    expect(existsSync(join(projectRoot, '.github/workflows/warm-ci-cache.yml'))).toBe(false);
    expect(existsSync(join(projectRoot, '.github/actions/dependencies/action.yml'))).toBe(false);
    expect(existsSync(join(projectRoot, '.github/actions/browsers/action.yml'))).toBe(true);
    expect(existsSync(join(projectRoot, 'scripts/ci-install-webkit-deps.sh'))).toBe(true);
    expect(existsSync(join(projectRoot, 'scripts/ci-install-chromium-font.sh'))).toBe(true);
  });

  test('shared browsers action resolves lockfile pins, caches binaries/sysroot, and verifies host launch without Docker or Ruby', () => {
    const action = readRepoFile('.github/actions/browsers/action.yml');
    expect(action).toContain('resolveLockedPlaywrightVersion');
    expect(action).toContain('playwright-browsers-v1-');
    expect(action).toContain('path: ~/.cache/ms-playwright');
    expect(action).toContain(
      "webkit-sysroot-v1-${{ runner.os }}-${{ runner.arch }}-ubuntu-24.04-${{ steps.meta.outputs.image }}-${{ hashFiles('scripts/ci-install-webkit-deps.sh') }}",
    );
    expect(action).toContain('bash scripts/ci-install-webkit-deps.sh build');
    expect(action).toContain('bash scripts/ci-install-webkit-deps.sh apply');
    expect(action).toContain('bash scripts/ci-install-chromium-font.sh');
    expect(action).toContain('vp exec e2e-web install');
    expect(action).toContain('vp exec node scripts/verify-ci-browsers.ts');
    expect(action).toContain('host --from-lockfile --target "$TARGET"');
    expect(action).toContain('--check-launch');
    expect(action).not.toMatch(/\bruby\b/u);
    expect(action).not.toContain('mcr.microsoft.com/playwright');
    expect(action).not.toMatch(/\b(?:dockerd|docker exec|docker pull|docker run)\b/u);
    expect(action).not.toMatch(/version !== ['"]\d+\.\d+\.\d+['"]/u);

    const usesRefs = [...action.matchAll(/^\s+(?:-\s+)?uses:\s*(\S+)/gm)].map((match) => match[1]);
    expect(usesRefs.length).toBeGreaterThan(0);
    for (const ref of usesRefs) {
      expect(ref, `browsers action pins ${ref} to a full SHA`).toMatch(/@[0-9a-f]{40}$/u);
    }
  });

  test('all browser workflows delegate to ./.github/actions/browsers and never pull Playwright Docker images', () => {
    for (const relPath of browserWorkflows) {
      const text = readRepoFile(relPath);
      expect(text, `${relPath} must use ./.github/actions/browsers`).toContain(
        'uses: ./.github/actions/browsers',
      );
      expect(text, `${relPath} must not duplicate e2e-web install directly`).not.toContain(
        'e2e-web install',
      );
      expect(text, `${relPath} must not reference mcr.microsoft.com/playwright`).not.toContain(
        'mcr.microsoft.com/playwright',
      );
      expect(text, `${relPath} must not start dockerd or docker exec`).not.toMatch(
        /\b(?:dockerd|docker exec|docker pull|docker run)\b/u,
      );
      expect(text, `${relPath} must not reference ci-playwright-images.py`).not.toContain(
        'ci-playwright-images.py',
      );
      expect(text, `${relPath} must not hardcode playwright semver`).not.toMatch(
        /version !== ['"]\d+\.\d+\.\d+['"]/u,
      );
    }
  });
});
