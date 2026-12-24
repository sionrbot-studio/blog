import * as fc from 'fast-check';
import { describe, expect, test } from 'vite-plus/test';
import { resolveLocale, supportedLocales } from '../../src/i18n/locales';
import { dictionaries, formatMessage, useT } from '../../src/i18n/t';

const propertyOptions = { numRuns: 200 } as const;

const keyArb = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,12}$/, { size: 'max' });
const literalTextArb = fc
  .string({ unit: 'grapheme', maxLength: 20, size: 'max' })
  .filter((value) => !value.includes('{') && !value.includes('}'));

const trickyParamValueArb = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 24, size: 'max' }),
  fc.integer({ min: -100_000, max: 100_000 }),
  fc.constantFrom('$', '$$', '$&', '$`', "$'", '$1', '$99', '$<key>', '{nested}', '{first}'),
  fc
    .tuple(
      fc.constantFrom('$', '$$', '$&', '$`', "$'", '$1', '{other}', '{first}'),
      fc.string({ unit: 'grapheme', maxLength: 16, size: 'max' }),
    )
    .map(([token, tail]) => `${token}${tail}`),
);

const inheritedKeys = [
  '__proto__',
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
] as const;

describe('i18n formatting and locale properties', () => {
  test('formatMessage interpolates replacement metacharacters and nested braces literally', async () => {
    await fc.assert(
      fc.property(
        literalTextArb,
        literalTextArb,
        literalTextArb,
        keyArb,
        keyArb,
        trickyParamValueArb,
        trickyParamValueArb,
        fc.boolean(),
        (
          prefix,
          middle,
          suffix,
          firstKey,
          rawSecondKey,
          rawFirstValue,
          secondValue,
          embedSecondPlaceholder,
        ) => {
          const secondKey = rawSecondKey === firstKey ? `${rawSecondKey}_2` : rawSecondKey;
          const firstValue = embedSecondPlaceholder
            ? `${String(rawFirstValue)}{${secondKey}}{${firstKey}}`
            : rawFirstValue;
          const template = `${prefix}{${firstKey}}${middle}{${secondKey}}:{${firstKey}}${suffix}`;
          const rendered = formatMessage(template, {
            [firstKey]: firstValue,
            [secondKey]: secondValue,
          });
          expect(rendered).toBe(
            `${prefix}${String(firstValue)}${middle}${String(secondValue)}:${String(firstValue)}${suffix}`,
          );
        },
      ),
      propertyOptions,
    );
  });

  test('formatMessage rejects missing and inherited Object.prototype keys unless owned', async () => {
    const inheritedKeyArb = fc.constantFrom(...inheritedKeys);

    await fc.assert(
      fc.property(
        literalTextArb,
        literalTextArb,
        inheritedKeyArb,
        trickyParamValueArb,
        (prefix, suffix, key, value) => {
          const template = `${prefix}{${key}}${suffix}`;
          expect(() => formatMessage(template, { unrelated: 'ok' })).toThrow(
            /Missing message parameter/,
          );

          const ownedParams: Record<string, string | number> = {};
          Object.defineProperty(ownedParams, key, {
            value,
            enumerable: true,
            configurable: true,
            writable: true,
          });
          expect(formatMessage(template, ownedParams)).toBe(`${prefix}${String(value)}${suffix}`);
        },
      ),
      propertyOptions,
    );

    await fc.assert(
      fc.property(literalTextArb, literalTextArb, keyArb, (prefix, suffix, missingKey) => {
        const presentKey = `${missingKey}_present`;
        expect(() =>
          formatMessage(`${prefix}{${missingKey}}${suffix}`, { [presentKey]: 'ok' }),
        ).toThrow(/Missing message parameter/);
      }),
      propertyOptions,
    );
  });

  test('resolveLocale and useT are total functions immune to arbitrary or prototype inputs', async () => {
    const arbitraryLocaleArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom('en', 'zh', 'zh-Hans', ...inheritedKeys),
      fc.string({ unit: 'binary', maxLength: 32, size: 'max' }),
    );

    await fc.assert(
      fc.property(arbitraryLocaleArb, (input) => {
        const resolved = resolveLocale(input);
        expect(supportedLocales).toContain(resolved);
        expect(resolved).toBe(input === 'zh' || input === 'zh-Hans' ? 'zh-Hans' : 'en');
        expect(useT(input)).toBe(dictionaries[resolved]);
      }),
      propertyOptions,
    );
  });
});
