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

export default {
  ...(process.env.E2E_RUN_MANIFEST !== undefined
    ? e2eConfiguration()
    : directE2EConfig({
        tests: 'tests/e2e/ai/**/*.e2e.ts',
        workers: 2,
        fullyParallel: false,
      })),
  agents: {
    default: {
      model,
      providerOptions,
      context:
        'A reading-focused personal blog. Judge the visible rendering of tables, code and mathematics for legibility, contrast and overlap.',
      maxSteps: 12,
      maxModelCalls: 16,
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
