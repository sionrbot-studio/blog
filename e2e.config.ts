import type { E2EConfig } from 'e2e';
import { directE2EConfig, e2eConfiguration } from './tests/support/e2e-targets.ts';

// Direct CLI/MCP usage needs no manifest. The suite runner supplies one for preview tests.
export default {
  ...(process.env.E2E_RUN_MANIFEST !== undefined ? e2eConfiguration() : directE2EConfig()),
} satisfies E2EConfig;
