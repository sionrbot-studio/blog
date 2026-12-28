import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { finalizeDistManifest } from '../../scripts/finalize-dist-manifest.ts';

const code = 'a'.repeat(40);
const entry = '{"languages":{}}\r\n';
const digest = createHash('sha256').update(entry).digest('hex');
const root = () => mkdtempSync(join(tmpdir(), 'deploy-test-'));
let dist: string;
afterEach(() => rmSync(dist, { recursive: true, force: true }));

test('finalizes manifest, emits digest output, and upgrades historical headers once', () => {
  dist = root();
  mkdirSync(join(dist, 'pagefind'));
  writeFileSync(join(dist, 'pagefind/pagefind-entry.json'), entry);
  const current = readFileSync('public/_headers', 'utf8');
  writeFileSync(join(dist, '_headers'), current.split('/.well-known/')[0]!);
  const githubOutput = join(dist, 'output');

  const contentSha = 'b'.repeat(40);
  finalizeDistManifest({ dist, codeSha: code, contentSha, githubOutput });
  expect(readFileSync(githubOutput, 'utf8')).toBe(`pagefind_entry_sha256=${digest}\n`);
  const manifest = JSON.parse(readFileSync(join(dist, '.well-known/deploy.json'), 'utf8'));
  expect(manifest).toEqual({
    codeSha: code,
    contentSha,
    pagefindEntrySha256: digest,
    builtAt: new Date(manifest.builtAt).toISOString(),
  });

  finalizeDistManifest({ dist, codeSha: code, contentSha: 'fixture' });
  expect(readFileSync(join(dist, '_headers'), 'utf8')).toBe(current);
  const fixtureManifest = JSON.parse(readFileSync(join(dist, '.well-known/deploy.json'), 'utf8'));
  expect(fixtureManifest.contentSha).toBe('fixture');
  expect(fixtureManifest.pagefindEntrySha256).toBe(digest);
});

test('rejects missing paths, missing entry and invalid revisions', () => {
  dist = root();
  expect(() => finalizeDistManifest({ dist: '', codeSha: code, contentSha: 'fixture' })).toThrow(
    'Missing --dist',
  );
  expect(() =>
    finalizeDistManifest({ dist, codeSha: code.toUpperCase(), contentSha: 'fixture' }),
  ).toThrow('Invalid --code-sha');
  expect(() => finalizeDistManifest({ dist, codeSha: 'fixture', contentSha: 'fixture' })).toThrow(
    'Invalid --code-sha',
  );
  expect(() => finalizeDistManifest({ dist, codeSha: code, contentSha: 'main' })).toThrow(
    'Invalid --content-sha',
  );
  expect(() => finalizeDistManifest({ dist, codeSha: code, contentSha: 'fixture' })).toThrow(
    'pagefind-entry.json',
  );
});
