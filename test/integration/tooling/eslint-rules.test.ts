import { ESLint } from 'eslint';
import { describe, expect, test } from 'vite-plus/test';

describe('Astro ESLint invariant rule regressions', () => {
  const eslint = new ESLint();

  async function lintAstro(code: string, filePath: string) {
    const [result] = await eslint.lintText(code, { filePath });
    return result!.messages.map((message) => `${message.ruleId}: ${message.message}`);
  }

  test.each([
    ['---\nvoid navigator.language;\n---\n<p />', 'navigator.language'],
    ['<p>{document.cookie}</p>', 'document.cookie'],
    ['<script>void sessionStorage;</script>', 'sessionStorage'],
    ['<script is:inline>void localStorage;</script>', 'localStorage'],
  ])('checks Astro frontmatter, markup and client scripts in %s', async (code, name) => {
    expect(await lintAstro(code, 'src/components/Probe.astro')).toEqual([
      expect.stringMatching(new RegExp('^site/browser-state: .*' + name)),
    ]);
  });

  test('checks direct, computed and destructured browser access in script files', async () => {
    const code = `void window.navigator.language;
    void globalThis['navigator']['languages'];
    void globalThis.localStorage;
    void document.cookie;
    void sessionStorage;
    void window['sessionStorage'];
    void window.document['cookie'];
    const {language: alias} = navigator; void alias;
    const {cookie} = globalThis.document; void cookie;
    void globalThis['localStorage'];
    void window.sessionStorage;`;
    const errors = await lintAstro(code, 'src/scripts/probe.ts');
    expect(errors).toHaveLength(11);
    expect(errors.every((m) => m.startsWith('site/browser-state:'))).toBe(true);
    expect(
      await lintAstro(
        "void obj.language; void obj.cookie; void 'navigator.language'; // localStorage",
        'src/scripts/probe.ts',
      ),
    ).toEqual([]);
    for (const ext of ['js', 'mjs']) {
      expect(await lintAstro('void navigator.language;', `src/scripts/probe.${ext}`)).toEqual([
        expect.stringMatching(/^site\/browser-state: .*navigator\.language/),
      ]);
    }
  });

  test('only allows direct theme calls in BaseLayout and ThemeToggle', async () => {
    const good = `<script>localStorage.getItem('theme'); localStorage.removeItem('theme');</script>
    <script is:inline>localStorage.setItem('theme','dark');</script>`;
    for (const path of [
      'src/components/common/ThemeToggle.astro',
      'src/layouts/BaseLayout.astro',
    ]) {
      expect(await lintAstro(good, path), path).toEqual([]);
    }
    expect(await lintAstro(good, 'src/components/ThemeToggle.astro')).toHaveLength(3);
    for (const expr of [
      "localStorage.setItem('locale','zh')",
      "window.localStorage.getItem('theme')",
      "globalThis['localStorage'].removeItem('theme')",
      'localStorage.clear()',
      'localStorage.getItem(key)',
      "localStorage['getItem']('theme')",
      'localStorage',
      'localStorage.getItem',
      "localStorage.setItem('theme')",
    ]) {
      expect(
        await lintAstro(`<script is:inline>void ${expr};</script>`, 'src/layouts/BaseLayout.astro'),
        expr,
      ).toEqual([
        "site/browser-state: Only direct localStorage calls for 'theme' in BaseLayout and ThemeToggle are allowed.",
      ]);
    }
  });

  test('rejects raw img, client:* islands, hex/chrome classes, external links/scripts, root hrefs, and dynamic t access', async () => {
    const bad = `---
import { useT } from '../i18n/t';
const { blog } = useT(Astro.currentLocale);
const inlineLabel = useT(Astro.currentLocale).blog;
const t = useT(Astro.currentLocale);
const key = 'blog';
const dynamicLabel = t[key];
const badCls = \`bg-[#123456] shadow-lg\`;
const slug = 'hello';
void blog;
void inlineLabel;
void dynamicLabel;
void badCls;
---
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />
<link rel="stylesheet" href={'//cdn.example.com/font.css'} />
<link rel="stylesheet" href={\`https://cdn.example.com/\${slug}.css\`} />
<script is:inline src="https://cdn.example.com/lib.js"></script>
<script is:inline src={'https://cdn.example.com/expr.js'}></script>
<script is:inline src={\`//cdn.example.com/\${slug}.js\`}></script>
<img src="/logo.svg" class="text-[#fff] rounded-xl backdrop-blur" />
<div class="bg-linear-[45deg,red,blue]"></div>
<Comp client:load />
<a href="/about/">About</a>
<a href={'/colophon/'}>Colophon</a>
<a href={\`/articles/\${slug}/\`}>Article</a>
`;
    const errors = await lintAstro(bad, 'src/components/Bad.astro');
    expect(errors.filter((e) => e.includes('raw <img>'))).toHaveLength(1);
    expect(errors.filter((e) => e.includes('client:*'))).toHaveLength(1);
    expect(errors.filter((e) => e.includes('arbitrary hex classes'))).toHaveLength(2);
    expect(errors.filter((e) => e.includes('editorial design system'))).toHaveLength(3);
    expect(errors.filter((e) => e.includes('Self-host all fonts and stylesheets'))).toHaveLength(3);
    expect(errors.filter((e) => e.includes('Self-host all scripts'))).toHaveLength(3);
    expect(errors.filter((e) => e.includes('hardcoded root-relative hrefs'))).toHaveLength(3);
    expect(errors.filter((e) => e.includes('Bind useT(...) to `const t` without'))).toHaveLength(1);
    expect(errors.filter((e) => e.includes('Bind useT(...) to `const t` before'))).toHaveLength(1);
    expect(errors.filter((e) => e.includes('instead of `t[...]`'))).toHaveLength(1);
  });

  test('avoids false positives on non-i18n `t[0]` indexing and dynamic base-prefixed href templates', async () => {
    const valid = `---
interface Props {
  base: string;
  items: [string, string][];
}
const { base, items } = Astro.props;
---
<dl>
  {items.map((t) => (
    <div>
      <dt>{t[0]}</dt>
      <dd><a href={\`\${base}/colophon/\`}>{t[1]}</a></dd>
    </div>
  ))}
</dl>
`;
    expect(await lintAstro(valid, 'src/components/sections/SpecList.astro')).toEqual([]);
  });

  test('blocks data fetching in src/components/sections/ while permitting type-only Post imports', async () => {
    const badSection = `---
import { getCollection } from 'astro:content';
import { getPosts } from '../../utils/posts';
const data = await fetch('/api');
void getCollection;
void getPosts;
void data;
---
<section></section>
`;
    const errors = await lintAstro(badSection, 'src/components/sections/BadSection.astro');
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining("no-restricted-imports: 'astro:content'"),
        expect.stringContaining("no-restricted-imports: 'getPosts'"),
        expect.stringContaining("no-restricted-globals: Unexpected use of 'fetch'"),
      ]),
    );

    const validSection = `---
import type { Post } from '../../utils/posts';
interface Props {
  posts: Post[];
}
const { posts } = Astro.props;
---
<section class="rounded-full"><a href="#top">{posts.length}</a></section>
`;
    expect(await lintAstro(validSection, 'src/components/sections/GoodSection.astro')).toEqual([]);
  });
});
