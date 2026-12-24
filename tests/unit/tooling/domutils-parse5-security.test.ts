import { createRequire, findPackageJSON } from 'node:module';
import { load } from 'cheerio';
import { describe, expect, test } from 'vite-plus/test';

const rootRequire = createRequire(import.meta.url);
const cheerio = rootRequire.resolve('cheerio');
const cheerioSelect = createRequire(cheerio).resolve('cheerio-select');
const astroRequire = createRequire(rootRequire.resolve('astro'));
const svgo = astroRequire.resolve('svgo');

const consumers = [
  ['cheerio', 'domutils', '4.1.0', cheerio],
  ['cheerio-select', 'domutils', '4.1.0', cheerioSelect],
  ['css-select', 'domutils', '4.1.0', createRequire(cheerioSelect).resolve('css-select')],
  ['astro -> svgo -> css-select', 'domutils', '4.1.0', createRequire(svgo).resolve('css-select')],
  ['cheerio', 'parse5', '8.1.1', cheerio],
] as const;

test.each(consumers)('%s resolves %s >= %s', (_, dependency, minimum, entry) => {
  const manifest = findPackageJSON(dependency, entry);
  if (!manifest) throw new Error(`Missing package.json for ${dependency}`);
  const { version } = rootRequire(manifest) as { version: string };
  expect(version).toMatch(/^\d+\.\d+\.\d+$/u);
  expect(version.localeCompare(minimum, 'en', { numeric: true }), version).toBeGreaterThanOrEqual(
    0,
  );
});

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

  test('preserves case-sensitive XML selectors', () => {
    const $ = parse('<root><Item>A</Item><item>B</item></root>', { xml: true });
    expect($('root > Item').text()).toBe('A');
    expect($('Item + item').text()).toBe('B');
  });

  test('parse5 accepts consecutive low surrogates (GHSA-wp8c-jm64-5g84)', () => {
    const input = '\uDC00\uDC00';
    expect(parse(input).root().text()).toBe(input);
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

test('release-please can query HTML with the node-html-parser adapter', () => {
  const releaseRequire = createRequire(rootRequire.resolve('release-please'));
  const { parse } = releaseRequire('node-html-parser') as {
    parse: (html: string) => { querySelector: (selector: string) => { text: string } | null };
  };
  const document = parse('<div><a>A</a><a>B</a></div>');
  expect(document.querySelector('div > a + a')?.text).toBe('B');
});
