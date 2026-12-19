import type { E2EConfig } from 'e2e';
import { agents } from './test/E2E/agent.ts';
import { directE2EConfig, e2eConfiguration } from './test/E2E/support/e2e-targets.ts';

// The repository root is the CLI/MCP base for globs, reports and replay keys.
export default {
  ...(process.env.E2E_RUN_MANIFEST === undefined ? directE2EConfig() : e2eConfiguration()),
  agents,
} satisfies E2EConfig;
