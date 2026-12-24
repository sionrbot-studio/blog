import { web } from '@e2e-dev/web';
import type { E2EConfig } from 'e2e';

export function createPreviewE2EConfig(env: NodeJS.ProcessEnv = process.env): E2EConfig {
  const url = env.APP_URL?.trim() || env.PREVIEW_URL?.trim() || 'http://127.0.0.1:4321/';
  return {
    projectId: 'sionrbot-blog-preview',
    tests: 'deterministic/preview/**/*.e2e.ts',
    targets: [
      {
        name: 'desktop',
        app: { url },
        engine: web({ browser: 'chromium', viewport: { width: 1280, height: 800 } }),
      },
    ],
    workers: 1,
    fullyParallel: false,
    retries: 0,
    reporters: ['list', 'json', 'markdown'],
    output: env.E2E_PREVIEW_REPORT_DIR || '.e2e/runs/latest/preview',
  };
}

export default createPreviewE2EConfig();
