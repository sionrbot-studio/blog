import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { google, type GoogleLanguageModelOptions } from '@ai-sdk/google';
import type { E2EConfig } from 'e2e';
import { directE2EConfig, e2eConfiguration } from './tests/support/e2e-targets.ts';

const localEnv = join(import.meta.dirname, '.env.e2e');
if (existsSync(localEnv)) process.loadEnvFile(localEnv);

const model = google(process.env.E2E_MODEL || 'gemini-4-hydrogen');
const providerOptions = {
  google: {
    thinkingConfig: { thinkingLevel: 'high' },
  } satisfies GoogleLanguageModelOptions,
};

// Direct CLI/MCP usage needs no manifest. The suite runner supplies one for preview tests.
export default {
  ...(process.env.E2E_RUN_MANIFEST !== undefined ? e2eConfiguration() : directE2EConfig()),
  agents: {
    default: {
      model,
      providerOptions,
      context:
        'A minimal, typography-first bilingual Astro static blog (English UI at /, Chinese UI at /zh/; authored posts retain original language). ' +
        'Use the on-screen Search dialog, Language switcher, theme toggle, navigation links, and forms as a reader would.',
      maxSteps: 15,
      maxModelCalls: 20,
    },
    explore: {
      model,
      providerOptions,
      context:
        'A minimal, typography-first bilingual Astro static blog (English at /, Chinese UI at /zh/, authored posts retain original language). ' +
        'Contact and newsletter forms may be intentionally disabled in unconfigured local builds. ' +
        'Not bugs: external links opening a new tab leave this tab unchanged; accessible text splits around inline links, so judge copy from rendered screenshots.',
      maxSteps: 40,
      maxModelCalls: 40,
    },
  },
} satisfies E2EConfig;
