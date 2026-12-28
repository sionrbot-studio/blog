import { join, resolve } from 'node:path';
import { z } from 'zod';

export const ALLOWED_CONTENT_IMAGE_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.avif',
  '.gif',
] as const;

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidBcp47Locale(value: string): boolean {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

export function createBlogFrontmatterSchema<TImage extends z.ZodType>(imageSchema: TImage) {
  return z
    .object({
      title: z.string().regex(/\S/, 'title must not be blank'),
      lang: z
        .string()
        .refine(isValidBcp47Locale, 'lang must be a valid BCP 47 language tag')
        .default('en'),
      description: z.string().max(160),
      pubDate: z.coerce.date(),
      updatedDate: z.coerce.date().optional(),
      heroImage: imageSchema.optional(),
      heroAlt: z.string().optional(),
      tags: z.array(z.string()).default([]),
      draft: z.boolean().default(false),
    })
    .refine((d) => !d.heroImage || d.heroAlt?.trim(), {
      message: 'heroAlt is required when heroImage is set',
      path: ['heroAlt'],
    });
}

export const blogFrontmatterSchema = createBlogFrontmatterSchema(z.string().min(1));

export const pageFrontmatterSchema = z.object({
  title: z.string().min(1),
  description: z.string().max(160).optional(),
  lang: z
    .string()
    .refine(isValidBcp47Locale, 'lang must be a valid BCP 47 language tag')
    .default('en'),
});

export interface ContentPaths {
  readonly external: boolean;
  readonly root: string;
  readonly blogDir: string;
  readonly pagesDir: string;
}

export function resolveContentPaths(env: NodeJS.ProcessEnv = process.env): ContentPaths {
  const configured = env.CONTENT_DIR?.trim();
  if (configured) {
    const root = resolve(configured);
    return {
      external: true,
      root,
      blogDir: join(root, 'blog'),
      pagesDir: join(root, 'pages'),
    };
  }
  return {
    external: false,
    root: './src/content',
    blogDir: './src/content/blog',
    pagesDir: './src/content/pages',
  };
}
