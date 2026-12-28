import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  blogFrontmatterSchema,
  isValidBcp47Locale,
  pageFrontmatterSchema,
  resolveContentPaths,
} from '../../src/content-schema';

describe('content schema primitives', () => {
  test('validates BCP 47 language tags and rejects malformed locales', () => {
    for (const locale of ['en', 'zh-Hans', 'fr-CA', 'pt-BR', 'sr-Latn-RS']) {
      expect(isValidBcp47Locale(locale), locale).toBe(true);
    }
    for (const locale of ['', 'not_a_language', 'en_US', '123', 'en-', 'zh--Hans']) {
      expect(isValidBcp47Locale(locale), locale).toBe(false);
    }
  });

  test('resolves local or trimmed external CONTENT_DIR paths', () => {
    expect(resolveContentPaths({})).toEqual({
      external: false,
      root: './src/content',
      blogDir: './src/content/blog',
      pagesDir: './src/content/pages',
    });
    expect(resolveContentPaths({ CONTENT_DIR: '   \t\n ' })).toEqual({
      external: false,
      root: './src/content',
      blogDir: './src/content/blog',
      pagesDir: './src/content/pages',
    });

    const expectedRoot = resolve('../sionrbot-content');
    expect(resolveContentPaths({ CONTENT_DIR: '  ../sionrbot-content  ' })).toEqual({
      external: true,
      root: expectedRoot,
      blogDir: join(expectedRoot, 'blog'),
      pagesDir: join(expectedRoot, 'pages'),
    });
  });
});

describe('blog and page frontmatter schemas', () => {
  const validBlog = {
    title: 'Schema control',
    description: 'Short summary.',
    pubDate: '2026-01-01',
  };

  test.each(['', '  ', '\t　'])('rejects blank article title %j', (title) => {
    const result = blogFrontmatterSchema.safeParse({ ...validBlog, title });
    expect(result.error?.issues[0]?.path).toEqual(['title']);
  });

  test('coerces dates and validates pubDate, updatedDate, and lang', () => {
    const parsed = blogFrontmatterSchema.parse(validBlog);
    expect(parsed.pubDate).toBeInstanceOf(Date);
    expect(parsed.pubDate.toISOString()).toBe('2026-01-01T00:00:00.000Z');

    const badDate = blogFrontmatterSchema.safeParse({ ...validBlog, pubDate: 'not-a-date' });
    expect(badDate.success).toBe(false);
    expect(badDate.error?.issues[0]?.path).toEqual(['pubDate']);

    const badLang = blogFrontmatterSchema.safeParse({ ...validBlog, lang: 'not_a_language' });
    expect(badLang.success).toBe(false);
    expect(badLang.error?.issues[0]?.path).toEqual(['lang']);

    const validLang = blogFrontmatterSchema.parse({
      ...validBlog,
      lang: 'fr-CA',
      updatedDate: '2026-02-03',
    });
    expect(validLang.lang).toBe('fr-CA');
    expect(validLang.updatedDate?.toISOString()).toBe('2026-02-03T00:00:00.000Z');
  });

  test('validates page frontmatter defaults, optional description limit, and lang', () => {
    expect(pageFrontmatterSchema.parse({ title: 'About' })).toEqual({
      title: 'About',
      lang: 'en',
    });
    expect(pageFrontmatterSchema.safeParse({ title: '' }).success).toBe(false);
    expect(
      pageFrontmatterSchema.safeParse({ title: 'About', description: 'x'.repeat(160) }).success,
    ).toBe(true);
    expect(
      pageFrontmatterSchema.safeParse({ title: 'About', description: 'x'.repeat(161) }).success,
    ).toBe(false);
    expect(pageFrontmatterSchema.safeParse({ title: 'About', lang: 'zh-Hans' }).success).toBe(true);
    expect(pageFrontmatterSchema.safeParse({ title: 'About', lang: 'bad_lang' }).success).toBe(
      false,
    );
  });
});
