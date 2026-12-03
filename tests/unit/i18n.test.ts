import { describe, expect, test } from 'vite-plus/test';
import en from '../../src/i18n/en';
import { dictionaries, formatMessage, useT } from '../../src/i18n/t';
import {
  assertDefaultLocale,
  astroLocales,
  defaultLocale,
  localeFromPath,
  localePath,
  resolveLocale,
  supportedLocales,
} from '../../src/i18n/locales';
import config from '../../x18n.config';

import { canonicalPath, localizedHref } from '../../src/i18n/links';

const placeholders = (text: string) =>
  [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))].sort();

describe('translation dictionaries', () => {
  test('keeps the registry, dictionaries and x18n in agreement', () => {
    expect(supportedLocales).toEqual(['en', 'zh-Hans']);
    expect(Object.keys(dictionaries)).toEqual(supportedLocales);
    expect(config.locales).toEqual(supportedLocales);
    expect(config.sourceLocale).toBe(defaultLocale);
    expect(astroLocales).toEqual(['en', { path: 'zh', codes: ['zh-Hans'] }]);
  });
  test.each(Object.entries(dictionaries))('%s preserves keys and placeholders', (_, dict) => {
    expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(dict[key].trim(), key).not.toBe('');
      expect(placeholders(dict[key]), key).toEqual(placeholders(en[key]));
    }
  });
  test.each(Object.entries(dictionaries))('selects the %s dictionary', (locale, dict) => {
    expect(useT(locale)).toBe(dict);
  });
  test.each([undefined, 'unsupported', 'constructor', 'toString', '__proto__'])(
    'safely defaults %s to English',
    (locale) => {
      expect(useT(locale)).toBe(en);
    },
  );
  test('maps only the supported route prefix to Chinese', () => {
    expect(resolveLocale('zh')).toBe('zh-Hans');
    expect(useT('zh')).toBe(dictionaries['zh-Hans']);
    expect(localePath('zh-Hans')).toBe('zh');
    expect(localeFromPath('/zh/articles/')).toBe('zh-Hans');
    expect(localeFromPath('/zh')).toBe('zh-Hans');
    expect(localeFromPath('/zhang/')).toBe('en');
    expect(localeFromPath('/articles/zh/')).toBe('en');
  });
  test('rejects an invalid configured default', () => {
    expect(() => assertDefaultLocale('ko')).toThrow('Unsupported default UI locale: ko');
    expect(() => assertDefaultLocale('constructor')).toThrow();
    expect(() => assertDefaultLocale('en')).not.toThrow();
  });
});

describe('message formatting', () => {
  test('replaces repeated and multiple parameters with literal values', () => {
    expect(formatMessage('{name} / {n} / {name}', { name: '中文 $& $1', n: 2 })).toBe(
      '中文 $& $1 / 2 / 中文 $& $1',
    );
  });
  test('reports missing and inherited parameters', () => {
    expect(() => formatMessage('{total}', {})).toThrow('Missing message parameter: total');
    expect(() => formatMessage('{constructor}', {})).toThrow(
      'Missing message parameter: constructor',
    );
  });
});

describe('localized page identities', () => {
  test.each(['/', '/about/', '/articles/example/', '/articles/tag/中文/', '/articles/2/'])(
    'round-trips %s',
    (path) => {
      const chinese = localizedHref(path, 'zh-Hans');
      expect(chinese).toBe(`/zh${path}`);
      expect(localizedHref(chinese, 'en')).toBe(path);
    },
  );
  test('preserves fragments and discards unrelated query state', () => {
    expect(localizedHref('/zh/articles/example/?utm_source=test#heading', 'en')).toBe(
      '/articles/example/#heading',
    );
    expect(canonicalPath('/articles/zh/')).toBe('/articles/zh/');
  });
  test.each(['https://example.com/', '//example.com/', 'blog/'])(
    'rejects non-site identity %s',
    (path) => {
      expect(() => localizedHref(path, 'zh')).toThrow('Expected a site-relative page path');
    },
  );
});
