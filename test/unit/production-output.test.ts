import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { checkProductionOutput } from '../../scripts/check-production-output';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});
async function output(base: string) {
  const directory = await mkdtemp(join(tmpdir(), 'production-output-'));
  directories.push(directory);
  for (const prefix of ['', 'zh/']) {
    await mkdir(join(directory, prefix), { recursive: true });
    await writeFile(
      join(directory, prefix, 'index.html'),
      `<link rel="canonical" href="https://fixture.example${base}">
      <dialog data-search-dialog><div data-search data-bundle="${base}pagefind/pagefind.js" data-base="${base}" data-post-base="${base}${prefix}articles/"></div></dialog>`,
    );
  }
  await mkdir(join(directory, 'pagefind'));
  await writeFile(join(directory, 'pagefind/pagefind.js'), 'export const pagefind_version = "1";');
  await writeFile(
    join(directory, 'pagefind/pagefind-entry.json'),
    JSON.stringify({ languages: { en: { hash: 'en_abc123', page_count: 1 } } }),
  );
  await writeFile(join(directory, 'pagefind/pagefind.en_abc123.pf_meta'), 'index metadata');
  return directory;
}

test.each(['/', '/blog/'])('validates production search wiring at %s', async (base) => {
  await expect(
    checkProductionOutput(await output(base), `https://fixture.example${base}`),
  ).resolves.toBeUndefined();
});

test.each(['secretUser', ':secretPass', 'secretUser:secretPass'])(
  'rejects deployment credentials without logging them (%s)',
  async (credentials) => {
    const site = 'https://' + credentials + '@fixture.example/';
    await expect(checkProductionOutput(await output('/'), site)).rejects.toThrow(
      /^Expected an HTTP site URL without credentials, query or fragment$/,
    );
    const result = spawnSync(
      process.execPath,
      ['scripts/content.ts', 'check', '--dir', 'src/content', '--build'],
      {
        encoding: 'utf8',
        env: { ...process.env, SITE_URL: site },
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('credentials');
    expect(result.stdout + result.stderr).not.toMatch(
      /secretUser|secretPass|Running production build/,
    );
  },
);

test('rejects output built for the other target', async () => {
  await expect(
    checkProductionOutput(await output('/'), 'https://fixture.example/blog/'),
  ).rejects.toThrow('canonical');
});

test('rejects a root search resource under a correct subpath canonical', async () => {
  const directory = await output('/blog/');
  await writeFile(
    join(directory, 'index.html'),
    '<link rel="canonical" href="https://fixture.example/blog/"><dialog data-search-dialog><div data-search data-bundle="/pagefind/pagefind.js" data-base="/blog/" data-post-base="/blog/articles/"></div></dialog>',
  );
  await expect(checkProductionOutput(directory, 'https://fixture.example/blog/')).rejects.toThrow(
    'deployment base',
  );
});

test('rejects a home page missing the global search dialog', async () => {
  const directory = await output('/');
  await writeFile(
    join(directory, 'zh/index.html'),
    '<link rel="canonical" href="https://fixture.example/">',
  );
  await expect(checkProductionOutput(directory, 'https://fixture.example/')).rejects.toThrow(
    'global search dialog',
  );
});

test('rejects HTML fallback masquerading as the search runtime', async () => {
  const directory = await output('/');
  await writeFile(join(directory, 'pagefind/pagefind.js'), '<html>pagefind_version</html>');
  await expect(checkProductionOutput(directory, 'https://fixture.example/')).rejects.toThrow(
    'JavaScript runtime',
  );
});

test('rejects an entry pointing to absent search metadata', async () => {
  const directory = await output('/');
  await rm(join(directory, 'pagefind/pagefind.en_abc123.pf_meta'));
  await expect(checkProductionOutput(directory, 'https://fixture.example/')).rejects.toThrow(
    'ENOENT',
  );
});
