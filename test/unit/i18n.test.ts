import { describe, expect, test } from 'vite-plus/test';
import en from '../../src/i18n/en';
import { dictionaries, useT } from '../../src/i18n/t';
import {
  assertDefaultLocale,
  astroLocales,
  resolveLocale,
  supportedLocales,
} from '../../src/i18n/locales';
import { isErrorPage } from '../../src/i18n/paths';

describe('translation dictionaries', () => {
  test('keeps the registry, dictionaries and Astro locales in agreement', () => {
    expect(supportedLocales).toEqual(['en', 'zh-Hans']);
    expect(Object.keys(dictionaries)).toEqual(supportedLocales);
    expect(astroLocales).toEqual(['en', { path: 'zh', codes: ['zh-Hans'] }]);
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

  test('maps the zh route prefix to Chinese', () => {
    expect(resolveLocale('zh')).toBe('zh-Hans');
    expect(useT('zh')).toBe(dictionaries['zh-Hans']);
  });

  test('rejects an invalid configured default', () => {
    expect(() => assertDefaultLocale('ko')).toThrow('Unsupported default UI locale: ko');
    expect(() => assertDefaultLocale('constructor')).toThrow();
    expect(() => assertDefaultLocale('en')).not.toThrow();
  });
});

describe('error page detection', () => {
  test('identifies localized 404 routes under a subpath without matching article slugs', () => {
    const base = '/sionrbot-blog';
    expect(isErrorPage('/sionrbot-blog/404.html', base)).toBe(true);
    expect(isErrorPage('/sionrbot-blog/zh/404/', base)).toBe(true);
    expect(isErrorPage('/sionrbot-blog/articles/404/', base)).toBe(false);
  });
});
