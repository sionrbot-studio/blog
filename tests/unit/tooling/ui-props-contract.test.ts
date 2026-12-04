import type { ComponentProps } from 'astro/types';
import { expect, test } from 'vite-plus/test';
import type Button from '../../../src/components/ui/Button.astro';
import type { Post } from '../../../src/utils/posts';

type ButtonProps = ComponentProps<typeof Button>;

test('UI components and blog schema preserve backwards-compatible prop and field contracts', () => {
  const buttonDefault = {} satisfies ButtonProps;
  const buttonLink = { href: '/about/', variant: 'primary', class: 'mt-4' } satisfies ButtonProps;
  const buttonSubmit = {
    as: 'button',
    type: 'submit',
    variant: 'secondary',
    disabled: true,
  } satisfies ButtonProps;
  const postData: Post['data'] = {
    title: 'Title',
    lang: 'en',
    description: 'Description',
    pubDate: new Date('2026-01-01T00:00:00Z'),
    updatedDate: undefined,
    heroImage: undefined,
    heroAlt: undefined,
    tags: [],
    draft: false,
  };

  expect([
    Object.keys(buttonDefault).length,
    buttonLink.href,
    buttonSubmit.as,
    postData.lang,
  ]).toEqual([0, '/about/', 'button', 'en']);
});
