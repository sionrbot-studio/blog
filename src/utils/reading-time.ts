// Estimates reading time on the mdast before `math` expands equations into KaTeX HTML, and writes
// a positive integer minute count to `frontmatter.minutesRead` for both `.md` and `.mdx` files.
import type { SatteriProcessorOptions } from '@astrojs/markdown-satteri';

type Entry = NonNullable<SatteriProcessorOptions['mdastPlugins']>[number];
type Plugin = Extract<Entry, { name: string }>;

interface AstNode {
  readonly type: string;
  readonly value?: unknown;
  readonly children?: readonly AstNode[];
}

const WORDS_PER_MINUTE = 200;
const CJK_CHARS_PER_MINUTE = 300;
const CJK_RE = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/gu;
const WORD_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

const SKIPPED_TYPES = new Set([
  'yaml',
  'toml',
  'mdxjsEsm',
  'html',
  'definition',
  'mdxFlowExpression',
  'mdxTextExpression',
]);

// Inline containers join children without extra whitespace so formatted fragments like `**un**broken`
// stay a single word; block containers join with a space so headings, paragraphs, and table cells don't fuse.
const INLINE_CONTAINER_TYPES = new Set([
  'paragraph',
  'heading',
  'tableCell',
  'descriptionTerm',
  'emphasis',
  'strong',
  'delete',
  'link',
  'linkReference',
  'superscript',
  'subscript',
  'mdxJsxTextElement',
  'textDirective',
]);

function extractText(node: AstNode): string {
  if (SKIPPED_TYPES.has(node.type)) return '';
  if (node.type === 'break') return ' ';
  if (typeof node.value === 'string') return node.value;
  if (!Array.isArray(node.children)) return '';
  if (INLINE_CONTAINER_TYPES.has(node.type)) {
    return node.children.map(extractText).join('');
  }
  return node.children
    .map(extractText)
    .filter((part) => part.length > 0)
    .join(' ');
}

/** Estimate reading time in whole minutes (minimum 1) for English, CJK, and mixed text. */
export function estimateReadingMinutes(text: string): number {
  let cjkCount = 0;
  const withoutCjk = text.replace(CJK_RE, () => {
    cjkCount += 1;
    return ' ';
  });
  const wordCount = withoutCjk.match(WORD_RE)?.length ?? 0;
  const minutes = wordCount / WORDS_PER_MINUTE + cjkCount / CJK_CHARS_PER_MINUTE;
  return Math.max(1, Math.ceil(minutes));
}

export const readingTime: Plugin = {
  name: 'reading-time',
  after(root, ctx) {
    if (ctx.data.astro) {
      ctx.data.astro.frontmatter.minutesRead = estimateReadingMinutes(extractText(root));
    }
  },
};
