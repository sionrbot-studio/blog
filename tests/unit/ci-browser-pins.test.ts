import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { resolveLockedPlaywrightVersion } from '../../scripts/verify-ci-browsers.ts';
import { projectRoot } from '../support/build-fixture.ts';

function readRepoFile(relativePath: string): string {
  return readFileSync(join(projectRoot, relativePath), 'utf8');
}

describe('Host-native Playwright browser setup stays locked and container-free', () => {
  test('lockfile resolves a semver playwright-core version and obsolete container scripts are removed', () => {
    const lockedVersion = resolveLockedPlaywrightVersion(readRepoFile('pnpm-lock.yaml'));
    expect(lockedVersion).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(existsSync(join(projectRoot, 'scripts/ci-playwright-images.py'))).toBe(false);
    expect(existsSync(join(projectRoot, 'scripts/ci-install-webkit-deps.sh'))).toBe(true);
    expect(existsSync(join(projectRoot, 'scripts/ci-install-chromium-font.sh'))).toBe(true);
  });

  test('CI, Release, Snapshots, and Cache Warmer workflows never pull Playwright Docker images', () => {
    for (const relPath of [
      '.github/workflows/ci.yml',
      '.github/workflows/release.yml',
      '.github/workflows/update-snapshots.yml',
      '.github/workflows/warm-ci-cache.yml',
    ]) {
      const text = readRepoFile(relPath);
      expect(text, `${relPath} must not reference mcr.microsoft.com/playwright`).not.toContain(
        'mcr.microsoft.com/playwright',
      );
      expect(text, `${relPath} must not start dockerd or docker exec`).not.toMatch(
        /\b(?:dockerd|docker exec|docker pull|docker run)\b/u,
      );
      expect(text, `${relPath} must not reference ci-playwright-images.py`).not.toContain(
        'ci-playwright-images.py',
      );
    }
  });

  test('CI, Release, and Snapshots workflows delegate browser checks to verify-ci-browsers.ts host mode without hardcoded semver checks', () => {
    for (const relPath of [
      '.github/workflows/ci.yml',
      '.github/workflows/release.yml',
      '.github/workflows/update-snapshots.yml',
    ]) {
      const text = readRepoFile(relPath);
      expect(text, relPath).toContain('scripts/verify-ci-browsers.ts host');
      expect(text, relPath).toContain('scripts/ci-install-webkit-deps.sh');
      expect(text, relPath).not.toMatch(/version !== ['"]\d+\.\d+\.\d+['"]/u);
    }
  });
});
