import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { google } from '@ai-sdk/google';
import { decisionFilter } from '@e2e-dev/decision';
import type { TestFilter, TestFilterCandidate } from 'e2e';
import { projectRoot } from './build-fixture.ts';

const areaRules: readonly {
  readonly prefixes: readonly string[];
  readonly tests: readonly string[];
}[] = [
  {
    prefixes: [
      'src/components/common/SearchDialog.astro',
      'src/scripts/search.ts',
      'src/scripts/search-dialog.ts',
      'src/integrations/search.ts',
    ],
    tests: [
      'tests/e2e/deterministic/default/search.e2e.ts',
      'tests/e2e/deterministic/production-path/navigation.e2e.ts',
    ],
  },
  {
    prefixes: ['src/components/common/ThemeToggle.astro'],
    tests: [
      'tests/e2e/deterministic/default/theme.e2e.ts',
      'tests/e2e/deterministic/default/accessibility.e2e.ts',
      'tests/e2e/deterministic/default/layout.e2e.ts',
      'tests/e2e/deterministic/default/search.e2e.ts',
      'tests/e2e/deterministic/i18n/navigation.e2e.ts',
      'tests/e2e/deterministic/rendering/visual.e2e.ts',
      'tests/e2e/ai/rendering/reading.e2e.ts',
    ],
  },
  {
    prefixes: [
      'src/components/sections/Newsletter.astro',
      'src/templates/Contact.astro',
      'src/pages/contact.astro',
      'src/pages/zh/contact.astro',
      'workers/contact/',
    ],
    tests: [
      'tests/e2e/deterministic/default/forms.e2e.ts',
      'tests/e2e/deterministic/default/accessibility.e2e.ts',
      'tests/e2e/deterministic/default/search.e2e.ts',
      'tests/e2e/deterministic/configured-forms/submission.e2e.ts',
      'tests/e2e/deterministic/rendering/reading.e2e.ts',
      'tests/e2e/deterministic/rendering/visual.e2e.ts',
      'tests/e2e/ai/rendering/reading.e2e.ts',
    ],
  },
  {
    prefixes: ['src/utils/math.ts', 'src/utils/table-scroll.ts'],
    tests: [
      'tests/e2e/deterministic/rendering/reading.e2e.ts',
      'tests/e2e/deterministic/rendering/visual.e2e.ts',
      'tests/e2e/ai/rendering/reading.e2e.ts',
      'tests/e2e/deterministic/default/reading-width.e2e.ts',
    ],
  },
  {
    prefixes: ['src/components/common/LanguageSwitcher.astro', 'src/i18n/'],
    tests: [
      'tests/e2e/deterministic/i18n/navigation.e2e.ts',
      'tests/e2e/deterministic/default/accessibility.e2e.ts',
      'tests/e2e/deterministic/default/layout.e2e.ts',
      'tests/e2e/deterministic/default/search.e2e.ts',
      'tests/e2e/deterministic/configured-forms/submission.e2e.ts',
      'tests/e2e/deterministic/production-path/navigation.e2e.ts',
    ],
  },
];

const nonBrowserPrefixes = [
  'README.md',
  'AGENTS.md',
  'THIRD-PARTY-NOTICES.md',
  'CHANGELOG.md',
  'docs/',
  '.agents/',
  'tests/unit/',
  'tests/build/',
];

function matchesPrefix(file: string, prefix: string): boolean {
  return prefix.endsWith('/') ? file.startsWith(prefix) : file === prefix;
}

function isDirectTestChange(file: string, test: TestFilterCandidate): boolean {
  const normalizedFile = file.normalize('NFC');
  const normalizedTest = test.file.normalize('NFC');
  return (
    normalizedFile === normalizedTest ||
    normalizedFile.startsWith(`${normalizedTest}-snapshots/`) ||
    (test.setupFile !== undefined && normalizedFile === test.setupFile.normalize('NFC'))
  );
}

function isE2ETestPath(file: string): boolean {
  return (
    file.startsWith('tests/e2e/') && (file.endsWith('.e2e.ts') || file.includes('-snapshots/'))
  );
}

/** Deterministic pre-filter: skips provably unrelated E2E tests and prioritizes affected files. */
export const areasFilter: TestFilter = {
  name: 'areas',
  filter(tests, { changes }) {
    const reachedFiles = new Set<string>();
    const directIds = new Set<string>();
    let unmapped: string | undefined;

    for (const file of changes.files) {
      let matched = false;
      for (const test of tests) {
        if (isDirectTestChange(file, test)) {
          directIds.add(test.id);
          matched = true;
        }
      }
      if (matched || isE2ETestPath(file)) continue;

      if (nonBrowserPrefixes.some((prefix) => matchesPrefix(file, prefix))) continue;

      const rules = areaRules.filter((rule) =>
        rule.prefixes.some((prefix) => matchesPrefix(file, prefix)),
      );
      if (rules.length > 0) {
        for (const rule of rules) {
          for (const testFile of rule.tests) reachedFiles.add(testFile);
        }
      } else {
        unmapped ??= file;
      }
    }

    const exclude: Record<string, string> = {};
    const relevance: Record<string, number> = {};
    for (const test of tests) {
      const normalizedTest = test.file.normalize('NFC');
      if (directIds.has(test.id) || reachedFiles.has(normalizedTest)) {
        relevance[test.id] = 1;
      } else if (unmapped === undefined) {
        exclude[test.id] = 'change does not touch this test area';
      }
    }

    if (unmapped === undefined) return { exclude, relevance };
    return {
      exclude,
      relevance,
      note: `${unmapped} is outside scoped areas; leaving remaining tests for downstream checks`,
    };
  },
};

const googleDecisionFilter = decisionFilter({
  model: google.decisionModel('gemini-decision-1'),
});

/** LLM decision filter via Google Decisions API; fails open when GOOGLE_GENERATIVE_AI_API_KEY is unset. */
export const prDecisionFilter: TestFilter = {
  name: 'decision',
  async filter(tests, context) {
    if (tests.length === 0) return { exclude: {} };
    if (process.env.GOOGLE_GENERATIVE_AI_API_KEY === undefined) {
      const localEnv = join(projectRoot, '.env.e2e');
      if (existsSync(localEnv)) process.loadEnvFile(localEnv);
    }
    if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) {
      return {
        exclude: {},
        note: 'GOOGLE_GENERATIVE_AI_API_KEY is not set; keeping all remaining tests',
      };
    }
    return googleDecisionFilter.filter(tests, context);
  },
};

export function e2eFilters(): TestFilter[] {
  return [areasFilter, prDecisionFilter];
}
