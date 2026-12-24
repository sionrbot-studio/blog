// src/config.ts — single entry point for site settings. Every site-specific value lives here; never hardcode them in components.
import { DEFAULT_SITE_URL } from './site-url';
import type en from './i18n/en';
import { defaultLocale } from './i18n/locales';
import defaultOgImage from './assets/og-default.png';

export const site = {
  name: 'Sionrbot personal blog',
  description: 'Sionrbot personal blog',
  url: DEFAULT_SITE_URL,
  locale: defaultLocale, // URL selects the UI language; registry lives in src/i18n/locales.ts
  author: 'sionrbot', // Site author, also used in SEO structured data
  defaultOgImage, // 1200×630. A post's heroImage takes precedence
} as const;

export const nav = (t: typeof en) =>
  ({
    header: [
      { label: t.blog, href: '/articles' },
      { label: t.about, href: '/about' },
      { label: t.search, action: 'search' },
    ],
    social: [
      {
        label: 'GitHub',
        href: 'https://github.com/sionrbot-studio/blog',
        icon: 'lucide:github',
      },
      // Icons are Lucide names (https://lucide.dev/icons), e.g. { label: 'Mastodon', href: '…', icon: 'lucide:at-sign' }
    ],
  }) as const;

export const seo = {
  titleTemplate: `%s · ${site.name}`,
  jsonLd: { type: 'Person' as 'Person' | 'Organization', name: site.author },
};

export const blog = {
  postsPerPage: 10,
  dropCap: true, // Drop the first letter of a post two lines, in the accent color
};

export const features = {
  darkMode: true,
};
