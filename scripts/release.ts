import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { GitHub, Manifest, type ReleasePullRequest } from 'release-please';
import { formatReleaseFile } from './release-format.ts';
export { formatReleaseFile } from './release-format.ts';

export const defaultReleaseBranch = 'main';

export function setInitialRelease(manifest: {
  releasedVersions: Record<string, { toString(): string }>;
  repositoryConfig: Record<string, { releaseAs?: string }>;
}): void {
  if (manifest.releasedVersions['.']?.toString() === '1.4.1') {
    manifest.repositoryConfig['.'].releaseAs = '1.5.0';
    // 1.4.1 is inherited theme metadata, not a release in this repository.
    // Do not generate a comparison link to a nonexistent origin tag.
    delete manifest.releasedVersions['.'];
  }
}

export async function createFormattedPullRequests<T extends Pick<ReleasePullRequest, 'updates'>>(
  manifest: {
    buildPullRequests(): Promise<T[]>;
    createPullRequests(): Promise<unknown>;
  },
  formatFile: (path: string, content: string) => string = formatReleaseFile,
): Promise<unknown> {
  const candidates = await manifest.buildPullRequests();
  for (const candidate of candidates) {
    for (const update of candidate.updates) {
      const updater = update.updater;
      update.updater = {
        updateContent(content, logger) {
          return formatFile(update.path, updater.updateContent(content, logger));
        },
      };
    }
  }
  // Keep the formatted updaters when createPullRequests internally builds again.
  // Its pending-release and existing-PR checks still run normally.
  manifest.buildPullRequests = async () => candidates;
  return manifest.createPullRequests();
}

export type ReleaseMode = 'sync' | 'pr' | 'check';

export function parseReleaseOptions(args: string[]): { mode: ReleaseMode; targetBranch: string } {
  const { positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {},
  });
  const [mode] = positionals;
  if (positionals.length !== 1 || !['sync', 'pr', 'check'].includes(mode ?? '')) {
    throw new Error('Usage: node scripts/release.ts <sync|pr|check>');
  }
  return { mode: mode as ReleaseMode, targetBranch: defaultReleaseBranch };
}

async function main(): Promise<void> {
  const { mode, targetBranch } = parseReleaseOptions(process.argv.slice(2));
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!token || !repository) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid GITHUB_REPOSITORY');
  const [owner, repo] = repository.split('/');
  const github = await GitHub.create({ owner, repo, token });
  // Maintain version PRs and repository tags without noisy automatic PR comments.
  github.commentOnIssue = async () => '';
  const manifest = await Manifest.fromManifest(github, targetBranch);
  setInitialRelease(manifest);

  if (mode === 'sync') {
    const releases = await manifest.createReleases();
    const published = releases.filter((entry) => entry !== undefined);
    if (published.length > 0) {
      console.log(
        `Published repository release(s): ${published.map((entry) => entry.tagName).join(', ')}`,
      );
    }
    await createFormattedPullRequests(manifest);
    return;
  }

  if (mode === 'pr') {
    await createFormattedPullRequests(manifest);
    return;
  }

  const pullRequests = await manifest.buildPullRequests();
  const releases = await manifest.buildReleases();
  console.log(
    JSON.stringify(
      {
        targetBranch,
        pullRequests: pullRequests.map((pullRequest) => ({
          title: pullRequest.title.toString(),
          version: pullRequest.version?.toString(),
          notes: pullRequest.body.toString(),
        })),
        releases: releases.map((release) => ({
          title: release.name,
          version: release.tag.version.toString(),
          tag: release.tag.toString(),
          sha: release.sha,
          notes: release.notes,
        })),
      },
      null,
      2,
    ),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Release command failed');
    process.exitCode = 1;
  });
}
