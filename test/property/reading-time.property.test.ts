import * as fc from 'fast-check';
import { describe, expect, test } from 'vite-plus/test';
import { estimateReadingMinutes } from '../../src/utils/reading-time';

const propertyOptions = { numRuns: 200 } as const;

const unicodeTextArb = fc.oneof(
  fc.string({ maxLength: 120, size: 'max' }),
  fc.string({ unit: 'grapheme', maxLength: 120, size: 'max' }),
  fc.string({ unit: 'binary', maxLength: 120, size: 'max' }),
);

const asciiWordArb = fc.stringMatching(/^[A-Za-z0-9]{1,10}$/);
const cjkCharArb = fc.oneof(
  fc.integer({ min: 0x4e00, max: 0x9fa5 }).map((code) => String.fromCodePoint(code)),
  fc.integer({ min: 0x3041, max: 0x3096 }).map((code) => String.fromCodePoint(code)),
  fc.integer({ min: 0x30a1, max: 0x30fa }).map((code) => String.fromCodePoint(code)),
);
const delimiterArb = fc.constantFrom(' ', '\n', '\t', ', ', '. ', ' / ', ' — ');
const boundaryCountArb = fc.constantFrom(0, 1, 199, 200, 201, 299, 300, 301, 400, 600);
const tokenCountArb = fc.oneof(boundaryCountArb, fc.integer({ min: 0, max: 900 }));
const wordPoolArb = fc.array(asciiWordArb, { minLength: 1, maxLength: 8 });
const cjkPoolArb = fc.array(cjkCharArb, { minLength: 1, maxLength: 8 });
const delimiterPoolArb = fc.array(delimiterArb, { minLength: 1, maxLength: 8 });

function buildDelimitedCorpus(
  wordCount: number,
  cjkCount: number,
  wordPool: readonly string[],
  cjkPool: readonly string[],
  delimiterPool: readonly string[],
  startWithWord: boolean,
): string {
  const total = wordCount + cjkCount;
  const parts: string[] = [];
  let wordsPlaced = 0;
  let cjkPlaced = 0;

  for (let index = 0; index < total; index += 1) {
    const placeWord =
      wordsPlaced < wordCount &&
      (cjkPlaced >= cjkCount || (index % 2 === 0 ? startWithWord : !startWithWord));

    if (placeWord) {
      parts.push(wordPool[wordsPlaced % wordPool.length]!);
      wordsPlaced += 1;
    } else {
      parts.push(cjkPool[cjkPlaced % cjkPool.length]!);
      cjkPlaced += 1;
    }
    parts.push(delimiterPool[index % delimiterPool.length]!);
  }

  return parts.join('');
}

const corpusOrUnicodeArb = fc.oneof(
  unicodeTextArb,
  fc
    .tuple(tokenCountArb, tokenCountArb, wordPoolArb, cjkPoolArb, delimiterPoolArb, fc.boolean())
    .map(([wordCount, cjkCount, wordPool, cjkPool, delimiterPool, startWithWord]) =>
      buildDelimitedCorpus(wordCount, cjkCount, wordPool, cjkPool, delimiterPool, startWithWord),
    ),
);

describe('reading time estimation properties', () => {
  test('estimateReadingMinutes always returns an integer >= 1 across arbitrary Unicode', async () => {
    await fc.assert(
      fc.property(corpusOrUnicodeArb, (text) => {
        const minutes = estimateReadingMinutes(text);
        expect(Number.isInteger(minutes)).toBe(true);
        expect(minutes).toBeGreaterThanOrEqual(1);
      }),
      propertyOptions,
    );
  });

  test('estimateReadingMinutes is monotonic under whitespace-delimited concatenation', async () => {
    await fc.assert(
      fc.property(corpusOrUnicodeArb, corpusOrUnicodeArb, (left, right) => {
        const combined = estimateReadingMinutes(`${left} ${right}`);
        expect(estimateReadingMinutes(left)).toBeLessThanOrEqual(combined);
        expect(estimateReadingMinutes(right)).toBeLessThanOrEqual(combined);
      }),
      propertyOptions,
    );
  });

  test('estimateReadingMinutes matches the exact ceiling oracle on delimited mixed corpora', async () => {
    await fc.assert(
      fc.property(
        tokenCountArb,
        tokenCountArb,
        wordPoolArb,
        cjkPoolArb,
        delimiterPoolArb,
        fc.boolean(),
        (wordCount, cjkCount, wordPool, cjkPool, delimiterPool, startWithWord) => {
          const text = buildDelimitedCorpus(
            wordCount,
            cjkCount,
            wordPool,
            cjkPool,
            delimiterPool,
            startWithWord,
          );
          const expected = Math.max(1, Math.ceil(wordCount / 200 + cjkCount / 300));
          expect(estimateReadingMinutes(text)).toBe(expected);
        },
      ),
      propertyOptions,
    );
  });
});
