import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { google, type GoogleLanguageModelOptions } from '@ai-sdk/google';

const env = join(import.meta.dirname, '../../.env.e2e');
if (existsSync(env)) process.loadEnvFile(env);

export const reader = {
  model: google('gemini-4-neon'),
  maxSteps: 15,
  maxModelCalls: 20,
  // Neon vision can exceed the default 30s even after the page is ready.
  judgmentTimeout: 90_000,
  providerOptions: {
    google: { thinkingConfig: { thinkingLevel: 'high' } } satisfies GoogleLanguageModelOptions,
  },
  context:
    'Use the visible controls of this bilingual blog. The interface and article can be in different languages.',
};

export const agents = {
  default: reader,
  reader,
  explore: {
    ...reader,
    maxSteps: 40,
    maxModelCalls: 40,
    context: `${reader.context} External links open in a new tab. Check screenshots for copy split across inline links.`,
  },
};
