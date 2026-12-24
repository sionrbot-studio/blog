import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { projectRoot } from '../../support/build-fixture.ts';

describe('E2E git ignore and Lighthouse shard config CLI checks', () => {
  test('ignores ephemeral .e2e artifacts while keeping .e2e/cache committable', () => {
    const ignored = spawnSync(
      'git',
      ['check-ignore', '.e2e/runs/latest/report.json', '.e2e/logs/dev.log', '.e2e/report.json'],
      { cwd: projectRoot, encoding: 'utf8' },
    );
    expect(ignored.status, ignored.stderr).toBe(0);
    expect(ignored.stdout.trim().split('\n')).toEqual([
      '.e2e/runs/latest/report.json',
      '.e2e/logs/dev.log',
      '.e2e/report.json',
    ]);

    const committable = spawnSync(
      'git',
      ['check-ignore', '.e2e/cache/', '.e2e/cache/sample-entry.json'],
      { cwd: projectRoot, encoding: 'utf8' },
    );
    expect(committable.status).toBe(1);
    expect(committable.stdout.trim()).toBe('');
  });

  test('lighthouserc.cjs partitions built routes across LHCI_SHARD values', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lhci-shard-check-'));
    try {
      for (const route of ['', 'articles/typography-sampler', 'about', 'zh', 'zh/about']) {
        mkdirSync(join(dir, 'dist', route), { recursive: true });
        writeFileSync(join(dir, 'dist', route, 'index.html'), '<html></html>');
      }
      const configPath = join(projectRoot, 'lighthouserc.cjs');
      const loadUrls = (shard?: string) => {
        const res = spawnSync(
          process.execPath,
          [
            '-e',
            'console.log(JSON.stringify(require(process.argv[1]).ci.collect.url))',
            configPath,
          ],
          {
            cwd: dir,
            env: shard ? { ...process.env, LHCI_SHARD: shard } : { ...process.env, LHCI_SHARD: '' },
            encoding: 'utf8',
          },
        );
        expect(res.status, res.stderr).toBe(0);
        return JSON.parse(res.stdout.trim()) as string[];
      };

      const shard1 = loadUrls('1/2');
      const shard2 = loadUrls('2/2');
      expect(shard1).toEqual([
        'http://localhost/',
        'http://localhost/about/',
        'http://localhost/zh/about/',
      ]);
      expect(shard2).toEqual([
        'http://localhost/articles/typography-sampler/',
        'http://localhost/zh/',
      ]);
      expect([...shard1, ...shard2].sort()).toEqual(loadUrls().sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
