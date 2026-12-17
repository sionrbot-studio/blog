import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';

const deployWorkflow = readFileSync(
  new URL('../../.github/workflows/deploy-site.yml', import.meta.url),
  'utf8',
);

const SETUP_VP_REF = 'voidzero-dev/setup-vp@12ac3887d08942687c0a9b09c59b320aacd7bf11';

describe('deploy-site.yml assembly workflow contract', () => {
  test('replaces dual-branch release.yml with explicit dispatch assembly on latest stable code tag and external content', () => {
    expect(existsSync(new URL('../../.github/workflows/release.yml', import.meta.url))).toBe(false);

    expect(deployWorkflow).toContain('workflow_dispatch:');
    expect(deployWorkflow).toContain('repository_dispatch:\n    types: [content-publish]');
    expect(deployWorkflow).toContain('default: latest');
    expect(deployWorkflow).toContain('default: main');
    expect(deployWorkflow).toContain(
      'concurrency:\n  group: release-production\n  cancel-in-progress: false',
    );
    expect(deployWorkflow).toContain("vars.CONTENT_REPO || 'sionrbot-studio/content'");
    expect(deployWorkflow).toContain('repos/${GITHUB_REPOSITORY}/releases/latest');
    expect(deployWorkflow).not.toContain('refs/heads/release');
    expect(deployWorkflow).not.toContain('release-please--branches--release');
  });

  test('validates content schema, builds with CONTENT_DIR, checks links, deploys prebuilt Workers, and smoke-checks headers', () => {
    expect(deployWorkflow).toContain(`uses: ${SETUP_VP_REF}`);
    expect(deployWorkflow).toContain('node scripts/content.ts check --dir "$PWD/.content-src"');
    expect(deployWorkflow).toContain('CONTENT_DIR="$PWD/.content-src" vp run --no-cache build');
    expect(deployWorkflow).toContain('node scripts/check-production-output.ts dist "$SITE_URL"');
    expect(deployWorkflow).toContain('vp run links:check:ci');
    expect(deployWorkflow).toContain('vp exec cf deploy ./dist --dry-run');
    expect(deployWorkflow).toContain('vp exec cf deploy --prebuilt --dry-run');
    expect(deployWorkflow).toContain(
      'vp exec cf deploy --prebuilt --tag "$DEPLOY_TAG" --message "$DEPLOY_MESSAGE"',
    );
    expect(deployWorkflow).toContain(
      'node scripts/smoke-site.ts --check-headers https://sionrbot.xyz/',
    );
    expect(deployWorkflow).toContain('environment:\n      name: cloudflare-workers');

    const usesRefs = [...deployWorkflow.matchAll(/^\s+(?:-\s+)?uses:\s*(\S+)/gm)].map(
      (match) => match[1],
    );
    expect(usesRefs.length).toBeGreaterThan(0);
    for (const ref of usesRefs) {
      expect(ref, `deploy-site.yml pins ${ref} to a full SHA`).toMatch(/@[0-9a-f]{40}$/u);
    }
  });
});
