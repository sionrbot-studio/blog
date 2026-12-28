import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  buildLighthousePasses,
  parseLighthouseArgs,
  parseLighthouseShard,
  runLighthouse,
} from '../../scripts/run-lighthouse.ts';
import { readSelectedCount } from '../../test/E2E/support/run-e2e.ts';
import {
  collectPreviewAppLogFailures,
  resolvePreviewUrl,
} from '../../test/E2E/verify-preview-browser.ts';

test('multi-pass counts distinguish empty selections from missing or invalid reports', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-report-'));
  const path = join(dir, 'report.json');
  try {
    await expect(readSelectedCount(dir)).rejects.toThrow(path);
    for (const raw of [
      '{',
      '{}',
      ...[-1, 0.5, '1', null].map((selected) => JSON.stringify({ run: { summary: { selected } } })),
    ]) {
      writeFileSync(path, raw);
      await expect(readSelectedCount(dir)).rejects.toThrow(path);
    }
    for (const selected of [0, 3]) {
      writeFileSync(path, JSON.stringify({ run: { summary: { selected } } }));
      await expect(readSelectedCount(dir)).resolves.toBe(selected);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('deployed preview suite', () => {
  const base = 'https://preview.example/';
  const missing = `${base}definitely-missing-preview-check/`;
  const allowed = new Set([missing]);

  test('accepts quiet attempts, normal console output and the intentional missing page', () => {
    const report = {
      run: {
        summary: { selected: 1, passed: 1, failed: 0 },
        errors: [],
        results: [
          {
            titlePath: ['missing'],
            attempts: [
              {},
              {
                appLog: [
                  { source: 'console', level: 'info', text: 'ready' },
                  { source: 'console', level: 'warning', text: 'deprecation' },
                  { source: 'network', level: 'warning', text: `GET ${missing} 404 Not Found` },
                ],
              },
            ],
          },
        ],
      },
    };
    expect(collectPreviewAppLogFailures(report, allowed)).toEqual([]);
  });

  test('reports console errors, uncaught exceptions and unexpected HTTP failures across all attempts', () => {
    const report = {
      run: {
        summary: { selected: 2, passed: 2, failed: 0 },
        errors: [],
        results: [
          {
            titlePath: ['home'],
            attempts: [
              { appLog: [{ source: 'console', level: 'error', text: 'boom' }] },
              { appLog: [{ source: 'error', level: 'error', text: 'Error: uncaught' }] },
            ],
          },
          {
            titlePath: ['search'],
            attempts: [
              {
                appLog: [
                  {
                    source: 'network',
                    level: 'warning',
                    text: `GET ${base}missing-asset.js 404 Not Found`,
                  },
                  { source: 'network', level: 'warning', text: `GET ${missing} 503 Unavailable` },
                  { source: 'network', level: 'error', text: `GET ${missing} 404 Not Found` },
                ],
              },
            ],
          },
        ],
      },
    };
    expect(collectPreviewAppLogFailures(report, allowed)).toEqual([
      'home [console]: boom',
      'home [error]: Error: uncaught',
      `search [network]: GET ${base}missing-asset.js 404 Not Found`,
      `search [network]: GET ${missing} 503 Unavailable`,
      `search [network]: GET ${missing} 404 Not Found`,
    ]);
  });
});

describe('preview browser check and Lighthouse CI helpers', () => {
  test('resolvePreviewUrl reads positional arg, APP_URL, or PREVIEW_URL and normalizes trailing slash', () => {
    expect(resolvePreviewUrl(['https://preview.sionrbot.workers.dev'], {}).href).toBe(
      'https://preview.sionrbot.workers.dev/',
    );
    expect(resolvePreviewUrl(['--', 'https://preview.sionrbot.workers.dev/'], {}).href).toBe(
      'https://preview.sionrbot.workers.dev/',
    );
    expect(resolvePreviewUrl([], { APP_URL: 'https://app.sionrbot.workers.dev' }).href).toBe(
      'https://app.sionrbot.workers.dev/',
    );
    expect(
      resolvePreviewUrl([], { PREVIEW_URL: 'https://fallback.sionrbot.workers.dev' }).href,
    ).toBe('https://fallback.sionrbot.workers.dev/');
    expect(() => resolvePreviewUrl([], {})).toThrow(/Missing preview URL/);
    expect(() => resolvePreviewUrl(['https://preview.sionrbot.workers.dev/?x=1'], {})).toThrow(
      /without credentials, query, or fragment/,
    );
  });

  test('buildLighthousePasses builds sequential mobile and desktop lhci autorun passes and runLighthouse requires dist', () => {
    expect(buildLighthousePasses({ chromePath: '/usr/bin/chromium', ci: true })).toEqual([
      {
        name: 'mobile',
        args: [
          'exec',
          'lhci',
          'autorun',
          '--config=lighthouserc.cjs',
          '--upload.outputDir=.lighthouseci/mobile',
          '--collect.chromePath=/usr/bin/chromium',
          '--collect.settings.chromeFlags=--no-sandbox',
        ],
      },
      {
        name: 'desktop',
        args: [
          'exec',
          'lhci',
          'autorun',
          '--config=lighthouserc.cjs',
          '--collect.settings.preset=desktop',
          '--upload.outputDir=.lighthouseci/desktop',
          '--collect.chromePath=/usr/bin/chromium',
          '--collect.settings.chromeFlags=--no-sandbox',
        ],
      },
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'lhci-dist-check-'));
    try {
      expect(() => runLighthouse(dir, {})).toThrow(/vp run build/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('shard probes require a URL array and honor the supplied environment for empty shards', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lhci-shard-'));
    const config = join(dir, 'lighthouserc.cjs');
    const run = () =>
      runLighthouse(dir, { TEST_SHARD: '2/2', CHROME_PATH: 'unused' }, ['--shard', '2/2']);
    try {
      mkdirSync(join(dir, 'dist'));
      writeFileSync(join(dir, 'dist/index.html'), '');
      expect(run).toThrow(/lighthouserc.cjs/);
      for (const url of [undefined, 'http://localhost/', [1], ['not a URL']]) {
        writeFileSync(config, 'module.exports = ' + JSON.stringify({ ci: { collect: { url } } }));
        expect(run).toThrow(/collect.url/);
      }
      writeFileSync(
        config,
        'module.exports = {ci:{collect:{url: process.env.TEST_SHARD === process.env.LHCI_SHARD ? [] : null}}}',
      );
      expect(run).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('parseLighthouseArgs and buildLighthousePasses support preset and shard partitioning', () => {
    expect(parseLighthouseArgs([])).toEqual({ preset: undefined, shard: undefined });
    expect(parseLighthouseArgs(['--', '--preset', 'mobile', '--shard=1/2'])).toEqual({
      preset: 'mobile',
      shard: { index: 1, total: 2 },
    });
    expect(parseLighthouseArgs(['--preset=desktop', '--shard', '2/2'])).toEqual({
      preset: 'desktop',
      shard: { index: 2, total: 2 },
    });
    expect(parseLighthouseArgs(['--preset', 'all'])).toEqual({
      preset: undefined,
      shard: undefined,
    });
    expect(() => parseLighthouseArgs(['--preset', 'tablet'])).toThrow(/Invalid --preset/);
    expect(() => parseLighthouseShard('0/2')).toThrow(/Invalid --shard/);
    expect(() => parseLighthouseShard('3/2')).toThrow(/shard index must be <= total/);
    expect(() => parseLighthouseArgs(['--unknown'])).toThrow(/Unsupported argument/);

    expect(
      buildLighthousePasses({
        chromePath: '/usr/bin/chromium',
        ci: true,
        preset: 'desktop',
        shard: { index: 2, total: 2 },
      }),
    ).toEqual([
      {
        name: 'desktop',
        args: [
          'exec',
          'lhci',
          'autorun',
          '--config=lighthouserc.cjs',
          '--collect.settings.preset=desktop',
          '--upload.outputDir=.lighthouseci/desktop-shard-2-of-2',
          '--collect.chromePath=/usr/bin/chromium',
          '--collect.settings.chromeFlags=--no-sandbox',
        ],
      },
    ]);
  });
});
