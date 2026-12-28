import { createRequire } from 'node:module';
import { load } from 'cheerio';
import { describe, expect, test } from 'vite-plus/test';

const rootRequire = createRequire(import.meta.url);
const cheerio = rootRequire.resolve('cheerio');
const cheerioSelect = createRequire(cheerio).resolve('cheerio-select');
const astroRequire = createRequire(rootRequire.resolve('astro'));

const commonjs = rootRequire('cheerio') as typeof import('cheerio');
describe.each([
  ['ESM', load],
  ['CommonJS', commonjs.load],
] as const)('Cheerio %s', (_, parse) => {
  test('selects HTML children, positions and siblings with the default adapter', () => {
    const $ = parse('<ul><li>A</li> <li>B</li><li class="last">C</li></ul>');
    const items = $('ul').find('li');
    expect(items.filter('.last, :first').text()).toBe('AC');
    expect(items.filter(':eq(1)').text()).toBe('B');
    expect($('ul > li:first-child + li').text()).toBe('B');
    expect($('li:first ~ li').text()).toBe('BC');
  });
});

test('css-select supplies its default adapter when called without options', () => {
  const { selectAll } = createRequire(cheerioSelect)('css-select') as {
    selectAll: (selector: string, root: unknown) => { attribs: Record<string, string> }[];
  };
  const $ = load('<div><span id="nested"></span></div><span id="other"></span>');
  const matches = selectAll('div > span', $.root().get(0));
  expect(matches.map((node) => node.attribs.id)).toEqual(['nested']);
});

test('Astro SVGO inlines CSS only on matching SVG paths', () => {
  const { optimize } = astroRequire('svgo') as {
    optimize: (svg: string, options: { plugins: string[] }) => { data: string };
  };
  const svg =
    '<svg><style>g > path.active { fill: red }</style><g><path class="active"/><path/></g></svg>';
  expect(optimize(svg, { plugins: ['inlineStyles'] }).data).toBe(
    '<svg><g><path style="fill:red"/><path/></g></svg>',
  );
});
