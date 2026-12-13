import { createSatteriMarkdownProcessor, satteri } from '@astrojs/markdown-satteri';
import { describe, expect, test } from 'vite-plus/test';
import { math } from '../../src/utils/math';
import { estimateReadingMinutes, readingTime } from '../../src/utils/reading-time';

const repeatWords = (count: number, word = 'essay') =>
  Array.from({ length: count }, () => word).join(' ');

describe('estimateReadingMinutes', () => {
  test('enforces a 1-minute minimum for empty or short content', () => {
    expect(estimateReadingMinutes('')).toBe(1);
    expect(estimateReadingMinutes('   \n\t  ')).toBe(1);
    expect(estimateReadingMinutes('Hello world.')).toBe(1);
  });

  test('rounds English prose up at 200 words per minute', () => {
    expect(estimateReadingMinutes(repeatWords(200))).toBe(1);
    expect(estimateReadingMinutes(repeatWords(201))).toBe(2);
    expect(estimateReadingMinutes(repeatWords(401))).toBe(3);
    expect(estimateReadingMinutes("don't well-known ".repeat(100))).toBe(1);
  });

  test('counts CJK characters at 300 characters per minute and combines mixed prose', () => {
    expect(estimateReadingMinutes('字'.repeat(300))).toBe(1);
    expect(estimateReadingMinutes('字'.repeat(301))).toBe(2);
    expect(estimateReadingMinutes('字'.repeat(601))).toBe(3);
    expect(estimateReadingMinutes(`${repeatWords(100)} ${'字'.repeat(150)}`)).toBe(1);
    expect(estimateReadingMinutes(`${repeatWords(101)} ${'字'.repeat(150)}`)).toBe(2);
    expect(estimateReadingMinutes('用Astro写博客')).toBe(1);
  });
});

describe('readingTime Sätteri mdast plugin', () => {
  test('injects frontmatter.minutesRead for Markdown while separating blocks and keeping inline words intact', async () => {
    const renderer = await createSatteriMarkdownProcessor({
      features: { math: true },
      mdastPlugins: [readingTime, math],
    });

    const headingAndParagraphs = [
      '# Heading',
      '',
      repeatWords(199),
      '',
      'Final **un**broken word.',
    ].join('\n');
    const regular = await renderer.render(headingAndParagraphs, { frontmatter: {} });
    // 1 heading + 199 words + 3 words ("Final", "unbroken", "word") = 203 words -> 2 min.
    expect(regular.metadata.frontmatter.minutesRead).toBe(2);

    const mathHeavy = await renderer.render(
      String.raw`Short note with math $\frac{a+b}{c+d}$ and:

$$
\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$
`,
      { frontmatter: {} },
    );
    expect(mathHeavy.metadata.frontmatter.hasMath).toBe(true);
    expect(mathHeavy.metadata.frontmatter.minutesRead).toBe(1);
  });

  test('injects frontmatter.minutesRead for MDX while skipping ESM imports and JSX expressions', async () => {
    const processor = satteri({
      features: { math: true },
      mdastPlugins: [readingTime, math],
    });
    const mdxRenderer = await processor.createMdxRenderer?.({}, { optimize: false });
    expect(mdxRenderer).toBeDefined();

    const frontmatter: Record<string, unknown> = { title: 'MDX post' };
    const source = [
      `import { helper } from './helper';`,
      `export const ignored = ${JSON.stringify(repeatWords(500))};`,
      '',
      'A short MDX paragraph with {helper("ignored expression words")} and <a href="/about/">a link</a>.',
      '',
      '字'.repeat(350),
    ].join('\n');

    const result = await mdxRenderer!.process(source, '/tmp/post.mdx', frontmatter);
    expect(frontmatter.minutesRead).toBe(2);
    expect(result.code).toContain('"minutesRead":2');
  });
});
