import * as fc from 'fast-check';
import { describe, expect, test } from 'vite-plus/test';
import { localizedHref, navigationHref } from '../../src/i18n/links';
import { localeFromPath, supportedLocales } from '../../src/i18n/locales';
import { canonicalPath, pageIdentity } from '../../src/i18n/paths';
import { withBase, withoutBase } from '../../src/utils/base-path';

const propertyOptions = { numRuns: 200 } as const;

const reservedSegments = fc.constantFrom('blog', 'zh', 'articles', 'tag', 'about', '中文', 'a%20b');
const asciiSegment = fc.stringMatching(/^[a-z0-9][a-z0-9._-]{0,12}$/, { size: 'max' });
const encodedSegment = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 12, size: 'max' })
  .map((value) => encodeURIComponent(value))
  .filter((value) => value.length > 0 && !value.includes('/'));

const segmentArb = fc.oneof(reservedSegments, asciiSegment, encodedSegment);

const baseArb = fc.oneof(
  fc.constant('/'),
  fc.constantFrom('/blog', '/blog/', '/zh', '/zh/', '/articles', '/articles/', '/a/b', '/a/b/'),
  fc
    .tuple(fc.array(segmentArb, { minLength: 1, maxLength: 3 }), fc.boolean())
    .map(([segments, trailingSlash]) => `/${segments.join('/')}${trailingSlash ? '/' : ''}`),
);

const sitePathArb = fc.oneof(
  fc.constant('/'),
  fc
    .tuple(fc.array(segmentArb, { minLength: 1, maxLength: 4 }), fc.boolean())
    .map(([segments, trailingSlash]) => `/${segments.join('/')}${trailingSlash ? '/' : ''}`),
);

const canonicalPathArb = fc.oneof(
  fc.constant('/'),
  fc
    .tuple(
      segmentArb.filter((segment) => segment !== 'zh'),
      fc.array(segmentArb, { minLength: 0, maxLength: 3 }),
      fc.boolean(),
    )
    .map(
      ([first, rest, trailingSlash]) => `/${[first, ...rest].join('/')}${trailingSlash ? '/' : ''}`,
    ),
);

const queryArb = fc.oneof(
  fc.constant(''),
  fc.stringMatching(/^[a-z0-9=&_%-]{0,16}$/, { size: 'max' }).map((query) => `?${query}`),
);

const hashArb = fc.oneof(
  fc.constant(''),
  fc.stringMatching(/^[a-z0-9._%-]{0,16}$/, { size: 'max' }).map((fragment) => `#${fragment}`),
);

const localeArb = fc.constantFrom(...supportedLocales);

const externalDestinationArb = fc.oneof(
  fc
    .stringMatching(/^[a-z0-9.-]{1,16}(?:\/[a-z0-9._-]{0,8}){0,3}$/, { size: 'max' })
    .map((rest) => `http://${rest}`),
  fc
    .stringMatching(/^[a-z0-9.-]{1,16}(?:\/[a-z0-9._-]{0,8}){0,3}$/, { size: 'max' })
    .map((rest) => `https://${rest}`),
  fc
    .stringMatching(/^[a-z0-9.-]{1,16}(?:\/[a-z0-9._-]{0,8}){0,3}$/, { size: 'max' })
    .map((rest) => `//${rest}`),
  fc.stringMatching(/^[a-z0-9._%+-]{1,10}@[a-z0-9.-]{1,10}$/).map((addr) => `mailto:${addr}`),
  fc.stringMatching(/^[a-z0-9_()]{1,16}$/, { size: 'max' }).map((expr) => `javascript:${expr}`),
);

const relativeNonRootPathArb = fc.oneof(
  fc.constant(''),
  fc.stringMatching(/^[a-z0-9._-][a-z0-9._/-]{0,20}$/, { size: 'max' }),
);

describe('url routing properties', () => {
  test('withoutBase inverts withBase across segment-valid bases and site-relative paths', async () => {
    await fc.assert(
      fc.property(sitePathArb, baseArb, (path, base) => {
        expect(withoutBase(withBase(path, base), base)).toBe(path);
      }),
      propertyOptions,
    );
  });

  test('withoutBase never strips partial segment prefixes', async () => {
    const tailArb = fc
      .string({ minLength: 1, maxLength: 16, size: 'max' })
      .filter((tail) => !tail.startsWith('/'));

    await fc.assert(
      fc.property(segmentArb, tailArb, fc.boolean(), (segment, tail, trailingSlash) => {
        const candidate = `/${segment}${tail}`;
        const base = `/${segment}${trailingSlash ? '/' : ''}`;
        expect(withoutBase(candidate, base)).toBe(candidate);
      }),
      propertyOptions,
    );
  });

  test('localizedHref adds and strips /zh prefixes with fragments across locales', async () => {
    await fc.assert(
      fc.property(canonicalPathArb, hashArb, (canonical, hash) => {
        const expectedZh = `/zh${canonical}${hash}`;
        const zhUrl = localizedHref(`${canonical}${hash}`, 'zh-Hans');
        const enFromZh = localizedHref(zhUrl, 'en');

        expect(zhUrl).toBe(expectedZh);
        expect(localizedHref(`${canonical}${hash}`, 'zh')).toBe(expectedZh);
        expect(enFromZh).toBe(`${canonical}${hash}`);
        expect(localeFromPath(`/zh${canonical}`, '/')).toBe('zh-Hans');
        expect(localeFromPath(canonical, '/')).toBe('en');
      }),
      propertyOptions,
    );
  });

  test('pageIdentity is idempotent and strips query and fragment while preserving canonicalPath', async () => {
    await fc.assert(
      fc.property(
        canonicalPathArb,
        localeArb,
        baseArb,
        queryArb,
        hashArb,
        (canonical, locale, base, query, hash) => {
          const localized = localizedHref(canonical, locale);
          const prefixed = withBase(localized, base);
          const identity = pageIdentity(`${prefixed}${query}${hash}`, base);

          expect(localeFromPath(localized, '/')).toBe(locale);
          expect(localeFromPath(prefixed, base)).toBe(locale);
          expect(identity).toBe(canonical);
          expect(pageIdentity(identity, '/')).toBe(identity);
          expect(canonicalPath(localized, '/')).toBe(canonical);
          expect(canonicalPath(prefixed, base)).toBe(withBase(canonical, base));
        },
      ),
      propertyOptions,
    );
  });

  test('pageIdentity, canonicalPath, and localizedHref reject external and non-root paths', async () => {
    const invalidPathArb = fc.oneof(externalDestinationArb, relativeNonRootPathArb);

    await fc.assert(
      fc.property(invalidPathArb, baseArb, localeArb, (invalidPath, base, locale) => {
        expect(() => pageIdentity(invalidPath, base)).toThrow();
        expect(() => canonicalPath(invalidPath, base)).toThrow();
        expect(() => localizedHref(invalidPath, locale)).toThrow();
      }),
      propertyOptions,
    );
  });

  test('navigationHref preserves external, protocol-relative, and fragment targets while localizing site paths', async () => {
    const passthroughArb = fc.oneof(
      externalDestinationArb,
      fc.stringMatching(/^[a-z0-9._%-]{0,16}$/, { size: 'max' }).map((fragment) => `#${fragment}`),
    );

    await fc.assert(
      fc.property(passthroughArb, localeArb, (href, locale) => {
        expect(navigationHref(href, locale)).toBe(href);
      }),
      propertyOptions,
    );

    await fc.assert(
      fc.property(canonicalPathArb, hashArb, localeArb, (canonical, hash, locale) => {
        const path = `${canonical}${hash}`;
        const expected = locale === 'zh-Hans' ? `/zh${canonical}${hash}` : path;
        expect(navigationHref(path, locale)).toBe(expected);
        expect(navigationHref(path, locale)).toBe(localizedHref(path, locale));
      }),
      propertyOptions,
    );
  });
});
