export function parseGitHubRepoFromRemoteUrl(remoteUrl: string): string | null {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(
      remoteUrl.trim(),
    );
  return match ? match[1]! : null;
}
