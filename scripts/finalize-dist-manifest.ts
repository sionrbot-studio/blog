import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export interface FinalizeDistManifestOptions {
  dist?: string;
  codeSha?: string;
  contentSha?: string;
  githubOutput?: string;
}

const SHA_RE = /^[0-9a-f]{40}$/;

export function finalizeDistManifest({
  dist,
  codeSha,
  contentSha,
  githubOutput,
}: FinalizeDistManifestOptions): void {
  if (!dist?.trim()) throw new Error('Missing --dist');
  if (!codeSha || !SHA_RE.test(codeSha)) throw new Error('Invalid --code-sha');
  if (!contentSha || (contentSha !== 'fixture' && !SHA_RE.test(contentSha)))
    throw new Error('Invalid --content-sha');

  const entry = readFileSync(join(dist, 'pagefind/pagefind-entry.json'));
  const pagefindEntrySha256 = createHash('sha256').update(entry).digest('hex');
  const headersPath = join(dist, '_headers');
  const rules = readFileSync(headersPath, 'utf8')
    .trimEnd()
    .split(/\r?\n(?=\S)/);
  for (const [path, directives] of [
    ['/.well-known/deploy.json', '  Cache-Control: no-store'],
    ['/pagefind/pagefind-entry.json', '  ! Cache-Control\n  Cache-Control: no-store'],
  ] as const) {
    const index = rules.findIndex((rule) => rule.split('\n')[0]?.trim() === path);
    const rule = rules[index] ?? path;
    const retained = rule
      .split(/\r?\n/)
      .filter((line) => !/^\s+(?:!\s*Cache-Control\s*$|Cache-Control:)/i.test(line));
    rules[index < 0 ? rules.length : index] = retained.join('\n').trimEnd() + '\n' + directives;
  }
  writeFileSync(headersPath, rules.map((rule) => rule.trimEnd()).join('\n\n') + '\n');
  mkdirSync(join(dist, '.well-known'), { recursive: true });
  const manifest = { codeSha, contentSha, pagefindEntrySha256, builtAt: new Date().toISOString() };
  writeFileSync(join(dist, '.well-known/deploy.json'), JSON.stringify(manifest) + '\n');
  if (githubOutput) {
    appendFileSync(githubOutput, `pagefind_entry_sha256=${pagefindEntrySha256}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      dist: { type: 'string' },
      'code-sha': { type: 'string' },
      'content-sha': { type: 'string' },
    },
  });
  finalizeDistManifest({
    dist: values.dist,
    codeSha: values['code-sha'],
    contentSha: values['content-sha'],
    githubOutput: process.env.GITHUB_OUTPUT,
  });
}
