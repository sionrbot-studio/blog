import { i18nPosts } from '../../../tests/fixtures/i18n.ts';
import { createFixture, type BuildFixture } from '../../../tests/support/build-fixture.ts';
import { defaultE2EPosts, renderingPost } from '../fixtures/posts.ts';
import type { E2EManifest } from './e2e-targets.ts';

const posts = {
  default: defaultE2EPosts,
  i18n: i18nPosts,
  rendering: [renderingPost],
};

// All targets in a variant share a read-only build and its real Pagefind index.
export async function prepareE2EVariant(variant: E2EManifest['variant']): Promise<BuildFixture> {
  const fixture = await createFixture(`e2e-${variant}`, { posts: posts[variant] });
  try {
    const result = await fixture.build();
    if (result.code !== 0) throw new Error(`E2E ${variant} build failed; see ${fixture.reportDir}`);
    return fixture;
  } catch (error) {
    await fixture.dispose();
    throw error;
  }
}
