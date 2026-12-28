import * as fc from 'fast-check';
import { describe, expect, test } from 'vite-plus/test';
import { parseFrontmatter, setFrontmatterBoolean } from '../../scripts/content-lib';
import { SLUG_PATTERN, blogFrontmatterSchema } from '../../src/content-schema';

const propertyOptions = { numRuns: 200 } as const;

const singleLineTitleCharArb = fc.oneof(
  fc.constantFrom(':', "'", '"', '#', '[', ']', '-', ' ', '\\', '中', '文', '日'),
  fc
    .string({ unit: 'grapheme-composite', minLength: 1, maxLength: 1 })
    .filter((ch) => !/[\n\r\u2028\u2029]/.test(ch)),
);

const singleLineTitleArb = fc
  .array(singleLineTitleCharArb, { minLength: 1, maxLength: 32, size: 'max' })
  .map((chars) => chars.join(''));

const bodySegmentArb = fc.oneof(
  fc.constant('---'),
  fc.constant('## Section'),
  fc.constant('Paragraph with 中文 and `code`.'),
  fc
    .string({ unit: 'grapheme-composite', minLength: 0, maxLength: 32, size: 'max' })
    .filter((line) => !line.includes('\r') && !line.includes('\n')),
);

const bodyArb = fc
  .tuple(fc.array(bodySegmentArb, { minLength: 1, maxLength: 6 }), fc.constantFrom('\n', '\r\n'))
  .map(([lines, eol]) => lines.join(eol));

function formatYamlScalar(value: string, style: 'single' | 'double'): string {
  return style === 'single' ? `'${value.replaceAll("'", "''")}'` : JSON.stringify(value);
}

const bmpCharArb = fc.integer({ min: 0x20, max: 0xd7ff }).map((code) => String.fromCharCode(code));
const bmpPaletteArb = fc.array(bmpCharArb, { minLength: 1, maxLength: 16, size: 'max' });

function buildBmpString(length: number, palette: readonly string[]): string {
  let result = '';
  for (let index = 0; index < length; index += 1) {
    result += palette[index % palette.length]!;
  }
  return result;
}

const fixedLengthStringArb = (minLength: number, maxLength: number) =>
  fc.array(bmpCharArb, { minLength, maxLength, size: 'max' }).map((chars) => chars.join(''));

describe('frontmatter parser and schema properties', () => {
  test('parseFrontmatter and setFrontmatterBoolean preserve LF-normalized bodies and stay idempotent', async () => {
    await fc.assert(
      fc.property(
        singleLineTitleArb,
        fc.constantFrom('single' as const, 'double' as const),
        fc.option(fc.boolean(), { nil: undefined }),
        fc.boolean(),
        bodyArb,
        fc.constantFrom('\n', '\r\n'),
        (title, quoteStyle, initialDraft, nextDraft, body, eol) => {
          const fmLines = [
            `title: ${formatYamlScalar(title, quoteStyle)}`,
            'description: "Property test description"',
            'pubDate: 2026-01-01',
            ...(initialDraft === undefined ? [] : [`draft: ${initialDraft}`]),
          ];
          const doc = ['---', ...fmLines, '---', body].join(eol);
          const expectedBody = body.replaceAll('\r\n', '\n');

          const parsed = parseFrontmatter(doc);
          expect(parsed.body).toBe(expectedBody);
          expect(parsed.data.title).toBe(title);

          const updatedOnce = setFrontmatterBoolean(doc, 'draft', nextDraft);
          const updatedTwice = setFrontmatterBoolean(updatedOnce, 'draft', nextDraft);
          expect(updatedTwice).toBe(updatedOnce);

          const reparsed = parseFrontmatter(updatedOnce);
          expect(reparsed.data.draft).toBe(nextDraft);
          expect(reparsed.data.title).toBe(title);
          expect(reparsed.body).toBe(expectedBody);
        },
      ),
      propertyOptions,
    );
  });

  test('blogFrontmatterSchema enforces the 160-character description boundary', async () => {
    const validLengthArb = fc.oneof(
      fc.constantFrom(0, 1, 159, 160),
      fc.integer({ min: 0, max: 160 }),
    );
    const invalidLengthArb = fc.oneof(
      fc.constantFrom(161, 162, 220),
      fc.integer({ min: 161, max: 220 }),
    );

    await fc.assert(
      fc.property(validLengthArb, bmpPaletteArb, (length, palette) => {
        const description = buildBmpString(length, palette);
        expect(description).toHaveLength(length);
        const result = blogFrontmatterSchema.safeParse({
          title: 'Valid title',
          description,
          pubDate: '2026-01-01',
        });
        expect(result.success).toBe(true);
      }),
      propertyOptions,
    );

    await fc.assert(
      fc.property(invalidLengthArb, bmpPaletteArb, (length, palette) => {
        const description = buildBmpString(length, palette);
        expect(description).toHaveLength(length);
        const result = blogFrontmatterSchema.safeParse({
          title: 'Valid title',
          description,
          pubDate: '2026-01-01',
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues.some((issue) => issue.path.join('.') === 'description')).toBe(
          true,
        );
      }),
      propertyOptions,
    );
  });

  test('blogFrontmatterSchema requires non-empty heroAlt whenever heroImage is set', async () => {
    const heroImageArb = fc
      .stringMatching(/^[a-z0-9_-]{1,16}$/, { size: 'max' })
      .map((name) => `./${name}.png`);

    await fc.assert(
      fc.property(
        heroImageArb,
        fc.constantFrom(undefined, '', ' ', '\t　'),
        fixedLengthStringArb(1, 40).filter((value) => value.trim().length > 0),
        (heroImage, missingAlt, validAlt) => {
          const invalid = blogFrontmatterSchema.safeParse({
            title: 'Hero test',
            description: 'Short description',
            pubDate: '2026-01-01',
            heroImage,
            heroAlt: missingAlt,
          });
          expect(invalid.success).toBe(false);
          expect(invalid.error?.issues.some((issue) => issue.path.join('.') === 'heroAlt')).toBe(
            true,
          );

          const valid = blogFrontmatterSchema.safeParse({
            title: 'Hero test',
            description: 'Short description',
            pubDate: '2026-01-01',
            heroImage,
            heroAlt: validAlt,
          });
          expect(valid.success).toBe(true);
        },
      ),
      propertyOptions,
    );
  });

  test('SLUG_PATTERN accepts lowercase hyphenated alphanumeric slugs and rejects invalid shapes', async () => {
    const validSlugArb = fc
      .array(fc.stringMatching(/^[a-z0-9]{1,8}$/), { minLength: 1, maxLength: 5 })
      .map((parts) => parts.join('-'));

    await fc.assert(
      fc.property(validSlugArb, (slug) => {
        expect(SLUG_PATTERN.test(slug)).toBe(true);
      }),
      propertyOptions,
    );

    const invalidSlugArb = fc.oneof(
      fc.constant(''),
      validSlugArb.map((slug) => `-${slug}`),
      validSlugArb.map((slug) => `${slug}-`),
      fc.tuple(validSlugArb, validSlugArb).map(([a, b]) => `${a}--${b}`),
      fc.tuple(validSlugArb, validSlugArb).map(([a, b]) => `${a} ${b}`),
      fc.tuple(validSlugArb, validSlugArb).map(([a, b]) => `${a}/${b}`),
      fc
        .tuple(
          fc.stringMatching(/^[a-z0-9]{0,4}$/),
          fc.stringMatching(/^[A-Z]{1,3}$/),
          fc.stringMatching(/^[a-z0-9]{0,4}$/),
        )
        .map(([left, upper, right]) => `${left}${upper}${right}`),
    );

    await fc.assert(
      fc.property(invalidSlugArb, (slug) => {
        expect(SLUG_PATTERN.test(slug)).toBe(false);
      }),
      propertyOptions,
    );
  });
});
