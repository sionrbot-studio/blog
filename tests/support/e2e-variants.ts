import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultE2EPosts } from '../fixtures/e2e-default.ts';
import { i18nPosts } from '../fixtures/i18n.ts';
import { createFixture, type BuildFixture } from './build-fixture.ts';
import { contactAccessKey, newsletterAction } from './e2e-forms.ts';
import type { E2EManifest } from './e2e-targets.ts';

function replaceOnce(source: string, pattern: RegExp, replacement: string, label: string): string {
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one ${label} anchor, found ${matches.length}`);
  }
  return source.replace(pattern, replacement);
}

/** Rewrite form credentials in a fixture copy of src/config.ts without touching nav actions. */
export function configureFormsConfig(
  source: string,
  values: { web3formsKey: string; newsletterAction: string } = {
    web3formsKey: contactAccessKey,
    newsletterAction,
  },
): string {
  let updated = replaceOnce(
    source,
    /(\bweb3formsKey:\s*)(['"])[^'"]*\2/g,
    `$1'${values.web3formsKey}'`,
    'web3formsKey',
  );
  updated = replaceOnce(
    updated,
    /(\bnewsletter:\s*\{\s*action:\s*)(['"])[^'"]*\2/g,
    `$1'${values.newsletterAction}'`,
    'newsletter.action',
  );
  return updated;
}

/** Every E2E variant builds an isolated copy so browser runs never mutate or depend on root dist. */
export async function prepareE2EVariant(variant: E2EManifest['variant']): Promise<BuildFixture> {
  const fixture = await createFixture(
    `e2e-${variant}`,
    variant === 'default'
      ? { posts: defaultE2EPosts }
      : variant === 'production-path'
        ? {
            siteUrl: 'https://fixture.example/blog/',
            posts: [
              {
                id: 'production-path',
                title: 'Production path article',
                pubDate: '2026-01-01',
                tags: [],
                lang: 'en',
                body: 'The original article contains pathconnectiontoken.',
              },
            ],
          }
        : variant === 'i18n'
          ? { posts: i18nPosts }
          : {},
  );
  try {
    if (variant === 'default') {
      const configPath = join(fixture.root, 'src/config.ts');
      await writeFile(
        configPath,
        configureFormsConfig(await readFile(configPath, 'utf8'), {
          web3formsKey: '',
          newsletterAction: '',
        }),
      );
    } else if (variant === 'rendering') {
      const longValue = 'unbroken_content_'.repeat(30);
      await writeFile(
        join(fixture.root, 'src/content/blog/e2e-rendering.mdx'),
        `---
title: E2E rendering specimen
description: Wide content and embedded sections for browser regression tests.
pubDate: 2020-01-01
tags: [E2E]
---

import Newsletter from '../../components/sections/Newsletter.astro';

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

<div class="not-prose breakout">
  <Newsletter title="Fixture newsletter" body="An embedded section retains its own layout." />
</div>
`,
      );
    } else if (variant === 'configured-forms') {
      const configPath = join(fixture.root, 'src/config.ts');
      await writeFile(configPath, configureFormsConfig(await readFile(configPath, 'utf8')));
      await writeFile(
        join(fixture.root, 'src/pages/e2e-newsletter-default.astro'),
        `---
import BaseLayout from '../layouts/BaseLayout.astro';
import Newsletter from '../components/sections/Newsletter.astro';
import { forms } from '../config';
---
<BaseLayout title="Default newsletter fixture">
  <h1>Default newsletter fixture</h1>
  <Newsletter
    title="Fixture newsletter"
    body="A subscription with default provider fields."
    action={forms.newsletter.action}
  />
</BaseLayout>
`,
      );
      await writeFile(
        join(fixture.root, 'src/pages/e2e-newsletter.astro'),
        `---
import BaseLayout from '../layouts/BaseLayout.astro';
import Newsletter from '../components/sections/Newsletter.astro';
import { forms } from '../config';
---
<BaseLayout title="Newsletter fixture">
  <h1>Newsletter fixture</h1>
  <Newsletter
    title="Fixture newsletter"
    body="A subscription with custom provider fields."
    action={forms.newsletter.action}
    field="subscriber_email"
    hidden={{ list: 'e2e-readers', source: 'fixture' }}
  />
</BaseLayout>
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
