import { defineCollection } from 'astro:content';
import { glob, type Loader } from 'astro/loaders';
import {
  createBlogFrontmatterSchema,
  pageFrontmatterSchema,
  resolveContentPaths,
} from './content-schema';

function contentGlobLoader(base: string): Loader {
  const inner = glob({ base, pattern: '**/*.{md,mdx}' });
  return {
    name: inner.name,
    load: async (context) => {
      if (context.meta.get('contentBase') !== base) {
        context.store.clear();
        context.meta.set('contentBase', base);
      }
      await inner.load(context);
    },
  };
}

const contentPaths = resolveContentPaths();

const blog = defineCollection({
  loader: contentGlobLoader(contentPaths.blogDir),
  schema: ({ image }) => createBlogFrontmatterSchema(image()),
});

const pages = defineCollection({
  loader: contentGlobLoader(contentPaths.pagesDir),
  schema: pageFrontmatterSchema,
});

export const collections = { blog, pages };
