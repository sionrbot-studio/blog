import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const excludedFiles = new Set([
  'README.md',
  'AGENTS.md',
  'LICENSE',
  'THIRD-PARTY-NOTICES.md',
  '.gitignore',
  'eslint.config.js',
  'e2e.config.ts',
  'lighthouserc.cjs',
  'scripts/check-commit-msg.ts',
  'scripts/update-toolchain.ts',
  '.github/PULL_REQUEST_TEMPLATE.md',
  '.github/workflows/ci.yml',
  '.github/workflows/pr-title.yml',
  '.github/workflows/preview-cleanup.yml',
  '.github/workflows/e2e-ai.yml',
  '.github/workflows/audit-dependencies.yml',
  '.github/workflows/update-dependencies.yml',
  '.github/workflows/update-toolchain.yml',
  '.github/workflows/update-snapshots.yml',
]);
const excludedDirs = ['docs/', '.agents/', 'test/', '.vite-hooks/', '.github/actions/'];

function changedFiles(before, sha) {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', before, sha, '--'], {
    encoding: 'utf8',
  });
}

export function shouldDeploy(before, sha, diff = changedFiles) {
  if (!/^[a-f0-9]{40}$/.test(before) || before === '0'.repeat(40)) return true;
  let raw;
  try {
    raw = diff(before, sha);
  } catch {
    return true;
  }
  if (!raw.endsWith('\0')) return true;
  return raw
    .slice(0, -1)
    .split('\0')
    .some((file) => !excludedFiles.has(file) && !excludedDirs.some((dir) => file.startsWith(dir)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(shouldDeploy(process.env.BEFORE_SHA, process.env.GITHUB_SHA));
}
