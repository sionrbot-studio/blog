import { readFileSync } from 'node:fs';

export const ALLOWED_TYPES = [
  'feat',
  'fix',
  'perf',
  'revert',
  'content',
  'docs',
  'chore',
  'test',
  'ci',
  'build',
  'refactor',
  'style',
] as const;
export const NON_RUNTIME_PERF_SCOPES = [
  'ci',
  'test',
  'e2e',
  'tooling',
  'verify',
  'build',
  'git',
] as const;
export const MAX_HEADER_LENGTH = 100;
export const RECOMMENDED_HEADER_LENGTH = 72;

export type CommitCheckMode = 'commit' | 'pr';
export type CommitCheckResult = {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
};

const conventional = new RegExp(
  String.raw`^(${ALLOWED_TYPES.join('|')})(?:\(([^()\r\n]+)\))?!?: \S[^\r\n]*$`,
  'u',
);

export function extractHeader(rawMessage: string): string {
  for (const line of rawMessage.split('\n')) {
    const header = line.replace(/\r$/, '');
    if (header === '# ------------------------ >8 ------------------------') break;
    if (!header.startsWith('#') && header.trim()) return header;
  }
  return '';
}

export function isBypassedHeader(header: string): boolean {
  return /^(?:Merge |Revert |(?:fixup|squash|amend)! )/.test(header);
}

export function checkCommitHeader(
  header: string,
  mode: CommitCheckMode = 'commit',
): CommitCheckResult {
  if (mode === 'commit' && isBypassedHeader(header)) return { ok: true, errors: [], warnings: [] };

  const errors: string[] = [];
  const warnings: string[] = [];
  const match = conventional.exec(header);
  if (!match) {
    errors.push(
      'Use a single-line Conventional Commit header, e.g. feat: add search or fix(ui): restore focus.',
    );
  }
  if (header.length > MAX_HEADER_LENGTH) {
    errors.push(`Limit the header to ${MAX_HEADER_LENGTH} characters.`);
  } else if (mode === 'commit' && header.length > RECOMMENDED_HEADER_LENGTH) {
    warnings.push(`Aim for a header of ${RECOMMENDED_HEADER_LENGTH} characters or fewer.`);
  }
  if (header.endsWith('.')) errors.push('Remove the trailing period from the header.');

  const scope = match?.[2]?.trim().toLowerCase();
  if (match?.[1] === 'perf' && NON_RUNTIME_PERF_SCOPES.some((value) => value === scope)) {
    const message = 'Use ci:, test:, build:, or chore: for non-runtime changes.';
    if (mode === 'pr') errors.push(message);
    else warnings.push(`Before opening a PR, update the title. ${message}`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function checkCommitMessage(rawMessage: string): CommitCheckResult {
  return checkCommitHeader(extractHeader(rawMessage), 'commit');
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) {
    console.error('Usage: node scripts/check-commit-msg.ts <commit-message-file>');
    process.exitCode = 1;
  } else {
    const result = checkCommitMessage(readFileSync(path, 'utf8'));
    for (const warning of result.warnings) console.error('Warning:', warning);
    for (const error of result.errors) console.error('Error:', error);
    if (!result.ok) process.exitCode = 1;
  }
}
