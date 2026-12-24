import * as fc from 'fast-check';
import { describe, expect, test } from 'vite-plus/test';
import { tagHref, tagSlug } from '../../src/utils/posts';

const propertyOptions = { numRuns: 200 } as const;

const whitespaceCharArb = fc.constantFrom(' ', '\t', '\n', '\r', '\u00a0', '\u3000');
const whitespaceRunArb = fc
  .array(whitespaceCharArb, { minLength: 1, maxLength: 5 })
  .map((chars) => chars.join(''));
const optionalWhitespaceArb = fc
  .array(whitespaceCharArb, { minLength: 0, maxLength: 4 })
  .map((chars) => chars.join(''));

const tagInputArb = fc.oneof(
  fc.string({ maxLength: 40, size: 'max' }),
  fc.string({ unit: 'grapheme', maxLength: 40, size: 'max' }),
);

const nonWhitespaceTokenArb = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 12, size: 'max' })
  .filter((token) => !/\s/.test(token) && !/\s/.test(token.toLowerCase()));

function perturbAsciiCase(input: string, flags: readonly boolean[]): string {
  let result = '';
  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index]!;
    if (/^[a-z]$/i.test(ch)) {
      result += flags[index % flags.length] ? ch.toUpperCase() : ch.toLowerCase();
    } else {
      result += ch;
    }
  }
  return result;
}

describe('tag slug and href properties', () => {
  test('tagSlug is idempotent and contains no ASCII uppercase or whitespace', async () => {
    await fc.assert(
      fc.property(tagInputArb, (rawTag) => {
        const slug = tagSlug(rawTag);
        expect(tagSlug(slug)).toBe(slug);
        expect(/[A-Z\s]/.test(slug)).toBe(false);
        expect(tagHref(rawTag)).toBe(`/articles/tag/${slug}/`);
      }),
      propertyOptions,
    );
  });

  test('tagSlug joins lowercased tokens with hyphens regardless of padding, whitespace runs, or ASCII case', async () => {
    await fc.assert(
      fc.property(
        optionalWhitespaceArb,
        optionalWhitespaceArb,
        fc.array(nonWhitespaceTokenArb, { minLength: 2, maxLength: 6 }),
        fc.array(whitespaceRunArb, { minLength: 5, maxLength: 5 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 16, size: 'max' }),
        (leading, trailing, tokens, separators, caseFlags) => {
          const expected = tokens.map((token) => token.toLowerCase()).join('-');
          const canonical = tokens.join(' ');
          const perturbed = tokens
            .map((token, idx) => {
              const transformed = perturbAsciiCase(token, caseFlags);
              return idx === 0 ? transformed : `${separators[idx - 1]}${transformed}`;
            })
            .join('');

          expect(tagSlug(`${leading}${perturbed}${trailing}`)).toBe(expected);
          expect(tagSlug(canonical)).toBe(expected);
        },
      ),
      propertyOptions,
    );
  });
});
