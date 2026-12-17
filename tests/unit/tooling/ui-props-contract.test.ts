import { expect, test } from 'vite-plus/test';
import type { Post } from '../../../src/utils/posts';

test('blog schema preserves backwards-compatible field contracts', () => {
  const postData: Post['data'] = {
    title: 'Title',
    lang: 'en',
    description: 'Description',
    pubDate: new Date('2026-01-01T00:00:00Z'),
    updatedDate: undefined,
    heroImage: undefined,
    heroAlt: undefined,
    tags: [],
    draft: false,
  };

  expect(postData.lang).toBe('en');
});
