function parseStableSemver(version: string): readonly [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (!match) throw new Error(`Expected stable semver, got ${version}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isAtLeastVersion(
  version: string,
  minimum: readonly [number, number, number],
): boolean {
  const [major, minor, patch] = parseStableSemver(version);
  const [minMajor, minMinor, minPatch] = minimum;
  if (major !== minMajor) return major > minMajor;
  if (minor !== minMinor) return minor > minMinor;
  return patch >= minPatch;
}
