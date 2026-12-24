import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { load } from 'cheerio';
import { describe, expect, test, vi } from 'vite-plus/test';
import { math } from '../../src/utils/math';
import { tableScroll } from '../../src/utils/table-scroll';

type MathContext = Parameters<NonNullable<typeof math.math>>[1];

function makeMathContext(sourceFormat: 'md' | 'mdx', withAstro = true) {
  const frontmatter: Record<string, unknown> = {};
  const ctx = {
    sourceFormat,
    data: withAstro ? { astro: { frontmatter } } : {},
  } as unknown as MathContext;
  return { ctx, frontmatter };
}

describe('math Sätteri mdast plugin', () => {
  test('renders inline and display math to html nodes in Markdown and flags hasMath', () => {
    const inline = makeMathContext('md');
    const inlineResult = math.inlineMath!(
      { type: 'inlineMath', value: 'E = mc^2' },
      inline.ctx,
    ) as {
      type: string;
      value: string;
    };
    expect(inline.frontmatter.hasMath).toBe(true);
    expect(inlineResult.type).toBe('html');
    expect(inlineResult.value).toContain('katex');
    expect(inlineResult.value).not.toContain('katex-display');

    const display = makeMathContext('md');
    const displayResult = math.math!({ type: 'math', value: '\\int_0^1 x\\,dx' }, display.ctx) as {
      type: string;
      value: string;
    };
    expect(display.frontmatter.hasMath).toBe(true);
    expect(displayResult.type).toBe('html');
    expect(displayResult.value).toContain('katex-display');
  });

  test('renders MDX math as raw JSX with mdxExpressions disabled', () => {
    const inline = makeMathContext('mdx');
    const inlineResult = math.inlineMath!(
      { type: 'inlineMath', value: 'a^2 + b^2 = c^2' },
      inline.ctx,
    ) as {
      raw: string;
      mdxExpressions: boolean;
    };
    expect(inline.frontmatter.hasMath).toBe(true);
    expect(inlineResult.mdxExpressions).toBe(false);
    expect(inlineResult.raw).toContain('katex');
    expect(inlineResult.raw).not.toContain('katex-display');

    const display = makeMathContext('mdx');
    const displayResult = math.math!({ type: 'math', value: '\\sum_{i=1}^n i' }, display.ctx) as {
      raw: string;
      mdxExpressions: boolean;
    };
    expect(display.frontmatter.hasMath).toBe(true);
    expect(displayResult.mdxExpressions).toBe(false);
    expect(displayResult.raw).toContain('katex-display');
  });

  test('renders mhchem equations without raw \\ce and keeps invalid LaTeX as .katex-error', () => {
    const chem = makeMathContext('md');
    const chemResult = math.inlineMath!({ type: 'inlineMath', value: '\\ce{H2O}' }, chem.ctx) as {
      type: string;
      value: string;
    };
    const $ = load(chemResult.value);
    expect($('.katex')).toHaveLength(1);
    expect($('.katex-error')).toHaveLength(0);
    const renderedText = $('.katex-html').text();
    expect(renderedText).not.toContain('\\ce');
    expect(renderedText).toContain('H');
    expect(renderedText).toContain('2');
    expect(renderedText).toContain('O');

    const invalid = makeMathContext('md', false);
    const invalidResult = math.math!(
      { type: 'math', value: '\\notarealcommand{' },
      invalid.ctx,
    ) as {
      type: string;
      value: string;
    };
    expect(invalidResult.type).toBe('html');
    expect(invalidResult.value).toContain('katex-error');
  });
});

describe('tableScroll Sätteri hast plugin', () => {
  test('wraps table elements in a div.table-scroll container via element.visit', async () => {
    if (!('element' in tableScroll) || !tableScroll.element) {
      throw new Error('Expected element hook on tableScroll');
    }
    const elementHook = tableScroll.element;
    if (typeof elementHook === 'function' || Array.isArray(elementHook)) {
      throw new Error('Expected filtered element hook on tableScroll');
    }
    expect(elementHook.filter).toEqual(['table']);

    const tableNode = { type: 'element', tagName: 'table', properties: {}, children: [] };
    const wrapNode = vi.fn();
    await elementHook.visit(tableNode as never, { wrapNode } as never);
    expect(wrapNode).toHaveBeenCalledExactlyOnceWith(tableNode, {
      type: 'element',
      tagName: 'div',
      properties: { className: ['table-scroll'] },
      children: [],
    });
  });

  test('wraps rendered Markdown tables inside div.table-scroll without altering table markup', async () => {
    const processor = await createSatteriMarkdownProcessor({
      hastPlugins: [tableScroll],
    });
    const rendered = await processor.render('| A | B |\n| --- | --- |\n| 1 | 2 |\n', {
      frontmatter: {},
    });
    expect(rendered.code).toMatch(/<div class="table-scroll"><table[\s>]/);
    expect(rendered.code).toContain('</table></div>');
  });
});
