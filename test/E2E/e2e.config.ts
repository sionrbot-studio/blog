import { join } from 'node:path';
import type { E2EConfig } from 'e2e';
import { reader } from './agent.ts';
import { browserTargets } from './support/browser-targets.ts';

const root = join(import.meta.dirname, '../..');

const preview = process.env.APP_URL?.trim();
const base = process.env.SITE_URL ? new URL(process.env.SITE_URL).pathname : '/';
const app = {
  // A fixed port lets both targets share Astro's single preview per checkout.
  url: preview || `http://127.0.0.1:4322${base}`,
  environment: 'test' as const,
  command: preview
    ? undefined
    : {
        cwd: root,
        executable: 'vp',
        args: ['run', 'preview', '--host', '127.0.0.1', '--port', '{port}'],
        inheritEnv: ['SITE_URL'],
        log: '.e2e/logs/preview.log',
      },
};

export default {
  projectId: 'sionrbot-blog-reading',
  tests: 'core-reading-flow.e2e.ts',
  targets: browserTargets(app),
  agents: { reader },
  fullyParallel: true,
  workers: 2,
  retries: 0,
  reporters: ['list', 'markdown'],
} satisfies E2EConfig;
