import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    dist: { type: 'string' },
    'code-sha': { type: 'string' },
    'content-sha': { type: 'string' },
  },
});
const { dist, 'code-sha': codeSha, 'content-sha': contentSha } = values;
const sha = /^[0-9a-f]{40}$/;
if (!dist?.trim()) throw new Error('Missing --dist');
if (!codeSha || !sha.test(codeSha)) throw new Error('Invalid --code-sha');
if (!contentSha || (contentSha !== 'fixture' && !sha.test(contentSha)))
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
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `pagefind_entry_sha256=${pagefindEntrySha256}\n`);
}
