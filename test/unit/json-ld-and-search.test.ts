import { describe, expect, test } from 'vite-plus/test';
import { formatSearchResultHref, formatSearchTags } from '../../src/scripts/search';
import { serializeJsonLd } from '../../src/utils/json-ld';

describe('serializeJsonLd', () => {
  test('escapes script-breaking < sequences and line separators while round-tripping JSON', () => {
    const payload = {
      '@context': 'https://schema.org',
      headline: 'Notes </script><script>alert(1)</script> <!-- comment -->',
      body: 'line\u2028break\u2029and <tag>',
      nested: [{ text: '<a & b>' }],
    };

    const serialized = serializeJsonLd(payload);
    expect(serialized).not.toContain('<');
    expect(serialized).not.toContain('\u2028');
    expect(serialized).not.toContain('\u2029');
    expect(serialized).toContain('\\u003c/script>');
    expect(serialized).toContain('\\u003c!--');
    expect(serialized).toContain('\\u2028');
    expect(serialized).toContain('\\u2029');
    expect(JSON.parse(serialized)).toEqual(payload);
  });

  test('rejects top-level values that JSON.stringify cannot serialize', () => {
    expect(() => serializeJsonLd(undefined)).toThrow(TypeError);
  });
});

describe('search formatting helpers', () => {
  test('formats search result hrefs across root, locale, subpath, nested, and special-character slugs', () => {
    expect(formatSearchResultHref('/', 'hello-world')).toBe('/hello-world/');
    expect(formatSearchResultHref('/articles/', 'hello-world')).toBe('/articles/hello-world/');
    expect(formatSearchResultHref('/zh/articles/', 'notes/astro-7')).toBe(
      '/zh/articles/notes/astro-7/',
    );
    expect(formatSearchResultHref('/blog/articles/', '2026/a b#1?x=2%3/中文')).toBe(
      '/blog/articles/2026/a%20b%231%3Fx%3D2%253/%E4%B8%AD%E6%96%87/',
    );
    expect(formatSearchResultHref('/blog/articles', 'plain')).toBe('/blog/articles/plain/');
  });

  test('formats serialized Pagefind tag metadata', () => {
    expect(formatSearchTags('[]')).toBe('');
    expect(formatSearchTags('["astro"]')).toBe('#astro');
    expect(formatSearchTags('["astro","i18n","中文"]')).toBe('#astro · #i18n · #中文');
  });
});
