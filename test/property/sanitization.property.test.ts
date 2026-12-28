import * as fc from 'fast-check';
import { describe, expect, test } from 'vite-plus/test';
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

describe('sanitization properties', () => {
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
});
