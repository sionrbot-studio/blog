import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  parsePlaywrightImageVersion,
  resolveLockedPlaywrightVersion,
} from '../../scripts/verify-ci-browsers.ts';
import { projectRoot } from '../support/build-fixture.ts';

function readRepoFile(relativePath: string): string {
  return readFileSync(join(projectRoot, relativePath), 'utf8');
}

function extractPlaywrightImage(workflowText: string): string {
  const match = /image:\s*&playwright_image\s+(\S+)/u.exec(workflowText);
  if (!match) throw new Error('Missing &playwright_image anchor');
  return match[1]!;
}

describe('Playwright CI/Release pins stay synchronized', () => {
  test('lockfile, OCI layer profile, release workflow, and cache warmer agree on Playwright version and image', () => {
    const lockedVersion = resolveLockedPlaywrightVersion(readRepoFile('pnpm-lock.yaml'));
    const imageScript = readRepoFile('scripts/ci-playwright-images.py');
    const scriptVersionMatch = /^PLAYWRIGHT_VERSION\s*=\s*"([^"]+)"/mu.exec(imageScript);
    expect(scriptVersionMatch).not.toBeNull();
    const scriptVersion = scriptVersionMatch![1]!;

    const releaseImage = extractPlaywrightImage(readRepoFile('.github/workflows/release.yml'));
    const warmCacheImage = extractPlaywrightImage(
      readRepoFile('.github/workflows/warm-ci-cache.yml'),
    );
    const snapshotsImage = extractPlaywrightImage(
      readRepoFile('.github/workflows/update-snapshots.yml'),
    );

    expect(releaseImage).toBe(warmCacheImage);
    expect(releaseImage).toBe(snapshotsImage);
    expect(parsePlaywrightImageVersion(releaseImage)).toBe(lockedVersion);
    expect(scriptVersion).toBe(lockedVersion);
  });

  test('CI and Release workflows delegate browser checks to verify-ci-browsers.ts without hardcoded semver checks', () => {
    const ci = readRepoFile('.github/workflows/ci.yml');
    const release = readRepoFile('.github/workflows/release.yml');
    expect(ci).toContain('scripts/verify-ci-browsers.ts container');
    expect(ci).toContain('scripts/verify-ci-browsers.ts version');
    expect(release).toContain('scripts/verify-ci-browsers.ts container');
    expect(ci).not.toMatch(/version !== ['"]\d+\.\d+\.\d+['"]/u);
    expect(release).not.toMatch(/version !== ['"]\d+\.\d+\.\d+['"]/u);
  });

  test('parsePlaywrightImageVersion rejects unpinned or malformed image references', () => {
    expect(
      parsePlaywrightImageVersion(
        `mcr.microsoft.com/playwright:v1.65.1-noble@sha256:${'a'.repeat(64)}`,
      ),
    ).toBe('1.65.1');
    expect(() => parsePlaywrightImageVersion('mcr.microsoft.com/playwright:v1.65.1-noble')).toThrow(
      /Expected digest-pinned Playwright image reference/,
    );
  });
});
