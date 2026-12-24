import * as fc from 'fast-check';
import { describe, expect, test } from 'vite-plus/test';
import { formatSearchResultHref, formatSearchTags } from '../../src/scripts/search';
import { serializeJsonLd } from '../../src/utils/json-ld';

const propertyOptions = { numRuns: 200 } as const;

const hazardousStringArb = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 32, size: 'max' }),
  fc.constantFrom('</script>', '<script>', '<!--', '<', '>', '\u2028', '\u2029'),
  fc
    .tuple(
      fc.string({ unit: 'grapheme', maxLength: 12, size: 'max' }),
      fc.constantFrom('</script>', '<script>', '<!--', '<', '>', '\u2028', '\u2029'),
      fc.string({ unit: 'grapheme', maxLength: 12, size: 'max' }),
    )
    .map(([before, token, after]) => `${before}${token}${after}`),
);

const enrichedJsonArb = fc.oneof(
  fc.jsonValue(),
  fc.letrec((tie) => ({
    leaf: fc.oneof(
      hazardousStringArb,
      fc.boolean(),
      fc.constant(null),
      fc.integer(),
      fc.double({ noNaN: true, noDefaultInfinity: true }),
    ),
    value: fc.oneof(
      { depthSize: 'small' },
      tie('leaf'),
      fc.array(tie('value'), { maxLength: 4 }),
      fc.dictionary(hazardousStringArb, tie('value'), { maxKeys: 4 }),
    ),
  })).value,
);

const searchBaseWithoutTrailingSlashArb = fc.oneof(
  fc.constant(''),
  fc
    .array(fc.stringMatching(/^[a-z0-9_-]{1,10}$/), { minLength: 1, maxLength: 3 })
    .map((segments) => `/${segments.join('/')}`),
);

const slugSegmentArb = fc
  .array(
    fc.oneof(
      fc.constantFrom('#', '?', '%', ' ', '&', '=', '中', '文', '日'),
      fc.string({ unit: 'grapheme', minLength: 1, maxLength: 1 }).filter((ch) => ch !== '/'),
    ),
    { minLength: 1, maxLength: 16, size: 'max' },
  )
  .map((parts) => parts.join(''));

describe('sanitization and search formatting properties', () => {
  test('serializeJsonLd escapes script and line-separator hazards while round-tripping JSON', async () => {
    await fc.assert(
      fc.property(enrichedJsonArb, (value) => {
        const serialized = serializeJsonLd(value);
        expect(serialized).not.toContain('<');
        expect(serialized).not.toContain('\u2028');
        expect(serialized).not.toContain('\u2029');
        expect(JSON.parse(serialized)).toEqual(JSON.parse(JSON.stringify(value)));
      }),
      propertyOptions,
    );
  });

  test('formatSearchResultHref normalizes trailing slashes, preserves segment count, and encodes segments reversibly', async () => {
    await fc.assert(
      fc.property(
        searchBaseWithoutTrailingSlashArb,
        fc.array(slugSegmentArb, { minLength: 1, maxLength: 5 }),
        (baseNoSlash, segments) => {
          const slug = segments.join('/');
          const withSlash = `${baseNoSlash}/`;
          const hrefWithSlash = formatSearchResultHref(withSlash, slug);

          if (baseNoSlash !== '') {
            expect(formatSearchResultHref(baseNoSlash, slug)).toBe(hrefWithSlash);
          }

          expect(hrefWithSlash.startsWith(withSlash)).toBe(true);
          expect(hrefWithSlash.endsWith('/')).toBe(true);

          const encodedBody = hrefWithSlash.slice(withSlash.length, -1);
          const encodedSegments = encodedBody.split('/');
          expect(encodedSegments).toHaveLength(segments.length);

          for (const encoded of encodedSegments) {
            expect(encoded).not.toContain('#');
            expect(encoded).not.toContain('?');
            expect(encoded).not.toContain(' ');
          }

          expect(encodedSegments.map((segment) => decodeURIComponent(segment))).toEqual(segments);
        },
      ),
      propertyOptions,
    );
  });

  test('formatSearchTags prefixes each tag with # and joins with middle dots', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.string({ unit: 'grapheme', maxLength: 24, size: 'max' }), {
          minLength: 0,
          maxLength: 10,
        }),
        (tags) => {
          expect(formatSearchTags(JSON.stringify(tags))).toBe(
            tags.map((tag) => `#${tag}`).join(' · '),
          );
        },
      ),
      propertyOptions,
    );
  });
});
