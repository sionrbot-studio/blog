import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultE2EPosts } from '../fixtures/e2e-default.ts';
import { i18nPosts } from '../fixtures/i18n.ts';
import { createFixture, type BuildFixture } from './build-fixture.ts';
import type { E2EManifest } from './e2e-targets.ts';

/** Every E2E variant builds an isolated copy so browser runs never mutate or depend on root dist. */
export async function prepareE2EVariant(variant: E2EManifest['variant']): Promise<BuildFixture> {
  const fixture = await createFixture(
    `e2e-${variant}`,
    variant === 'default'
      ? { posts: defaultE2EPosts }
      : variant === 'i18n'
        ? { posts: i18nPosts }
        : {},
  );
  try {
    if (variant === 'rendering') {
      const longValue = 'unbroken_content_'.repeat(30);
      await writeFile(
        join(fixture.root, 'src/content/blog/e2e-rendering.mdx'),
        `---
title: E2E rendering specimen
description: Wide content for browser regression tests.
pubDate: 2020-01-01
tags: [E2E]
---

## Wide table

| Identifier | Value |
| --- | --- |
| Wide row | ${longValue} |

## Long code

\`\`\`text
${longValue}
\`\`\`

## Wide equation

$$
${Array.from({ length: 50 }, (_, index) => `x_{${index}}`).join(' + ')} = 0
$$

## Reading checklist

- [x] Read the article
- [ ] Subscribe later
`,
      );
    }
    const result = await fixture.build();
    if (result.code !== 0) throw new Error(`E2E ${variant} build failed; see ${fixture.reportDir}`);
    return fixture;
  } catch (error) {
    await fixture.dispose();
    throw error;
  }
}
