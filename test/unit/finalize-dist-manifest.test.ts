import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';

const code = 'a'.repeat(40);
const entry = '{"languages":{}}\r\n';
const digest = createHash('sha256').update(entry).digest('hex');
const root = () => mkdtempSync(join(tmpdir(), 'deploy-test-'));
let dist: string;
afterEach(() => rmSync(dist, { recursive: true, force: true }));

function finalize(codeSha = code, contentSha = 'fixture', dir = dist) {
  return spawnSync(
    process.execPath,
    [
      'scripts/finalize-dist-manifest.ts',
      '--dist',
      dir,
      '--code-sha',
      codeSha,
      '--content-sha',
      contentSha,
    ],
    { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: join(dist, 'output') } },
  );
}

test.each(['fixture', 'b'.repeat(40)])(
  'finalizes %s and upgrades historical headers once',
  (content) => {
    dist = root();
    mkdirSync(join(dist, 'pagefind'));
    writeFileSync(join(dist, 'pagefind/pagefind-entry.json'), entry);
    const current = readFileSync('public/_headers', 'utf8');
    writeFileSync(join(dist, '_headers'), current.split('/.well-known/')[0]!);
    expect(finalize(code, content).status).toBe(0);
    expect(readFileSync(join(dist, 'output'), 'utf8')).toBe(`pagefind_entry_sha256=${digest}\n`);
    const manifest = JSON.parse(readFileSync(join(dist, '.well-known/deploy.json'), 'utf8'));
    expect(manifest).toEqual({
      codeSha: code,
      contentSha: content,
      pagefindEntrySha256: digest,
      builtAt: new Date(manifest.builtAt).toISOString(),
    });
    expect(finalize(code, content).status).toBe(0);
    expect(readFileSync(join(dist, '_headers'), 'utf8')).toBe(current);
    expect(current).toContain(
      '/pagefind/pagefind-entry.json\n  ! Cache-Control\n  Cache-Control: no-store',
    );
    expect(current).toContain('/.well-known/deploy.json\n  Cache-Control: no-store');
  },
);

test('rejects missing paths, missing entry and invalid revisions', () => {
  dist = root();
  expect(finalize(code, 'fixture', '').stderr).toContain('Missing --dist');
  expect(finalize(code.toUpperCase()).stderr).toContain('Invalid --code-sha');
  expect(finalize('fixture').stderr).toContain('Invalid --code-sha');
  expect(finalize(code, 'main').stderr).toContain('Invalid --content-sha');
  expect(finalize().stderr).toContain('pagefind-entry.json');
});
