import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import {
  ALLOWED_CONTENT_IMAGE_EXTENSIONS,
  SLUG_PATTERN,
  blogFrontmatterSchema,
  createBlogFrontmatterSchema,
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

  test('matches only hyphenated lowercase alphanumeric slugs', () => {
    for (const slug of ['hello', 'hello-world', 'astro-7-notes-2026', '404-guide']) {
      expect(SLUG_PATTERN.test(slug), slug).toBe(true);
    }
    for (const slug of ['', 'Hello', 'hello_world', '-leading', 'trailing-', 'a--b', 'nested/a']) {
      expect(SLUG_PATTERN.test(slug), slug).toBe(false);
    }
  });

  test('allows only supported raster content image extensions', () => {
    expect(ALLOWED_CONTENT_IMAGE_EXTENSIONS).toEqual([
      '.png',
      '.jpg',
      '.jpeg',
      '.webp',
      '.avif',
      '.gif',
    ]);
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

  test('applies default tags, draft, and lang while coercing dates', () => {
    const parsed = blogFrontmatterSchema.parse(validBlog);
    expect(parsed.tags).toEqual([]);
    expect(parsed.draft).toBe(false);
    expect(parsed.lang).toBe('en');
    expect(parsed.pubDate).toBeInstanceOf(Date);
    expect(parsed.pubDate.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  test('enforces description max length at 160 characters and rejects invalid pubDate or lang', () => {
    expect(
      blogFrontmatterSchema.safeParse({ ...validBlog, description: 'x'.repeat(160) }).success,
    ).toBe(true);
    const overLimit = blogFrontmatterSchema.safeParse({
      ...validBlog,
      description: 'x'.repeat(161),
    });
    expect(overLimit.success).toBe(false);
    expect(overLimit.error?.issues[0]?.path).toEqual(['description']);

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

  test('requires non-empty heroAlt whenever heroImage is set across custom image schemas', () => {
    const customSchema = createBlogFrontmatterSchema(
      z.object({ src: z.string(), width: z.number(), height: z.number() }),
    );
    const image = { src: '/hero.png', width: 1200, height: 630 };

    for (const heroAlt of [undefined, '', '   ', '\t　']) {
      const missing = customSchema.safeParse({ ...validBlog, heroImage: image, heroAlt });
      expect(missing.success).toBe(false);
      expect(missing.error?.issues[0]?.path).toEqual(['heroAlt']);
    }

    const withAlt = customSchema.parse({
      ...validBlog,
      heroImage: image,
      heroAlt: 'Hero alt text',
    });
    expect(withAlt.heroImage).toEqual(image);
    expect(withAlt.heroAlt).toBe('Hero alt text');
    expect(
      blogFrontmatterSchema.safeParse({ ...validBlog, heroImage: './cover.png' }).success,
    ).toBe(false);
    expect(blogFrontmatterSchema.safeParse({ ...validBlog, heroAlt: 'Unused alt' }).success).toBe(
      true,
    );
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
