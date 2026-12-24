import { ESLint } from 'eslint';
import { describe, expect, test } from 'vite-plus/test';
import {
  checkE2E,
  checkLinks,
  checkMessages,
  checkStructure,
  checkStyles,
  checkWorkflow,
  checkWorkspace,
} from '../../../scripts/verify-static-invariants.ts';

describe('repository contracts', () => {
  const pkg = { devDependencies: { vite: 'catalog:', 'vite-plus': 'catalog:' } };
  const workspace = `packages: ['.']
pmOnFail: ignore
catalog: { vite: 'npm:@voidzero-dev/vite-plus-core@8.4.2000' }
overrides: { 'vite@*': 'catalog:' }`;
  test('requires single-root catalog pins without framework dependencies', () => {
    expect(checkWorkspace(pkg, workspace)).toEqual([]);
    expect(checkWorkspace(pkg, 'packages: [')).toEqual([expect.stringContaining('invalid YAML')]);
    expect(checkWorkspace({ ...pkg, dependencies: { react: '1' } }, workspace)).toEqual([
      'package.json: forbidden UI framework react',
    ]);
    expect(
      checkWorkspace(
        { devDependencies: { '@astrojs/vue': '1' } },
        "packages: ['.', 'workers/*']\nnodeVersion: 24\nruntimeOnFail: warn",
      ),
    ).toEqual([
      'package.json: forbidden UI framework @astrojs/vue',
      'package.json: vite must use catalog:',
      'package.json: vite-plus must use catalog:',
      'pnpm-workspace.yaml: packages must contain only "."',
      'pnpm-workspace.yaml: remove duplicate nodeVersion',
      'pnpm-workspace.yaml: remove duplicate runtimeOnFail',
      'pnpm-workspace.yaml: pmOnFail must be ignore',
      'pnpm-workspace.yaml: vite must alias vite-plus-core',
      'pnpm-workspace.yaml: vite@* must use catalog:',
    ]);
  });
  test('requires mirrored template entrypoints and restricts public assets and barrels', () => {
    const pages = { 'index.astro': "import Page from '../templates/Home.astro';\n<Page />" };
    const paths = ['public/_headers', 'public/favicon.svg'];
    expect(
      checkStructure(paths, {
        ...pages,
        'zh/index.astro': "import Page from '../../templates/Home.astro';\n<Page />",
      }),
    ).toEqual([]);
    expect(checkStructure([...paths, 'public/bad.js'], pages)).toEqual([
      'Unexpected public asset: public/bad.js',
      'Missing src/pages/zh/index.astro',
    ]);
    expect(
      checkStructure(['tailwind.config.js', 'src/components/ui/index.ts'], {
        'zh/a.astro': '<p>inline</p>',
      }),
    ).toEqual([
      'Missing public/_headers',
      'Unexpected Tailwind config: tailwind.config.js',
      'Component barrel: src/components/ui/index.ts',
      'Missing src/pages/a.astro',
      'src/pages/zh/a.astro: delegate to src/templates/',
    ]);
  });
  test('checks relative Markdown links including references and keeps targets in the repo', () => {
    const markdown = `[ok](../a%20b.md#top) [web](https://example.org) [top](#top) \`[code](missing.md)\`
~~~md
[example](missing.md)
~~~
[ref]: ../a%20b.md?q=1 "title"`;
    expect(checkLinks('docs/index.md', markdown, (path) => path === 'a b.md')).toEqual([]);
    expect(
      checkLinks(
        'README.md',
        '[bad](missing.md)\n[ref]: ../escape',
        (path) => path === '../escape',
      ),
    ).toEqual(['README.md: broken link missing.md', 'README.md: broken link ../escape']);
  });
  test('rejects whitespace-only messages after trimming', () => {
    expect(checkMessages('en', { one: ' text ', two: ' \n\t ' })).toEqual([
      'src/i18n/en.ts: blank message two',
    ]);
    expect(checkMessages('zh-Hans', { one: '你好' })).toEqual([]);
  });
});

describe('design tokens and assets', () => {
  const tokens =
    '--color-background:#ffffff;--color-foreground:#000000;--color-primary:#111111;--color-muted:#222222;--color-border:#eeeeee;';
  const css = `@custom-variant dark (&:where(.dark, .dark *));
  @theme {${tokens}} @layer base { .dark {${tokens}} html { overflow-x: clip; } }
  @font-face { src: url('../assets/fonts/demo.woff2'); }
  .prose :where(p, h2):not(:where(.not-prose, .not-prose *)) {color: black;}`;
  const fonts = ['src/assets/fonts/demo.woff2', 'src/assets/fonts/OFL-demo.txt'];
  const check = (source: string) => checkStyles(source, fonts, 'OFL-demo.txt');
  test('requires matching hex colors and contrasts text with its own background', () => {
    expect(check(css)).toEqual([]);
    expect(check(css.replace('#222222', '#aaaaaa'))).toEqual([
      '@theme: --color-muted contrast below 4.5:1',
    ]);
    expect(check(css.replace('#111111', 'red'))).toEqual([
      '@theme: missing or invalid --color-primary (expected #rrggbb)',
    ]);
    expect(check(css.replace('.dark {', '.dark {--color-extra:#000000;'))).toEqual([
      '@theme: missing or invalid --color-extra (expected #rrggbb)',
    ]);
    expect(check('')).toEqual(
      expect.arrayContaining([
        'Missing @custom-variant dark',
        'Missing html overflow-x: clip',
        'Missing .woff2 references',
      ]),
    );
  });
  test('checks each selector inside layers, skipping comments and nested commas', () => {
    expect(
      check(
        css +
          `/* .prose a {} */ .prose aside {} @layer components {
      .prose p:not(:where(.not-prose, .not-prose *)), .prose aside p { color: red; }
    }`,
      ),
    ).toEqual([
      'Unguarded .prose selector: .prose aside',
      'Unguarded .prose selector: .prose aside p',
    ]);
  });
  test('rejects external, missing, or out-of-tree fonts and missing license attribution', () => {
    for (const resource of ['@import "https://example.org";', 'url(http://example.org/font)'])
      expect(check(css + resource)).toContain('External CSS resource');
    for (const url of ['../missing.woff2', '../assets/fonts/other.woff2'])
      expect(check(css.replace('../assets/fonts/demo.woff2', url))).toEqual([
        'Missing or nonlocal font: ' + url,
      ]);
    expect(checkStyles(css, fonts, '')).toEqual([
      'THIRD-PARTY-NOTICES.md: missing attribution for src/assets/fonts/OFL-demo.txt',
    ]);
    expect(checkStyles(css, fonts.slice(0, 1), '')).toEqual(['Missing OFL licenses']);
  });
});

describe('E2E sources', () => {
  const file = 'test/E2E/deterministic/demo.e2e.ts';
  test('checks all E2E files for direct browser driver dependencies', () => {
    expect(checkE2E('test/E2E/support/demo.ts', Buffer.from('playwright-core'))).toEqual([
      'test/E2E/support/demo.ts: playwright-core is forbidden in test/E2E',
    ]);
    expect(checkE2E('test/E2E/README.md', 'fetch()')).toEqual([]);
    expect(checkE2E('scripts/run-lighthouse.ts', 'playwright-core')).toEqual([]);
    expect(checkE2E('scripts/verify-ci-browsers.ts', 'playwright-core')).toEqual([]);
  });
  test('distinguishes top-level suites and request fixtures from nested calls and raw requests', () => {
    expect(checkE2E(file, "describe('desktop-only',()=>request.fetch('/')); // fetch()")).toEqual(
      [],
    );
    expect(
      checkE2E(
        file,
        "function nested(){\ndescribe('other-only',()=>{fetch('/'); viewportWidth(); navigator.userAgent; SEARCH_TEST_BASE;});}",
      ),
    ).toEqual([
      file + ': expected a top-level describe',
      file + ': unknown routing tag other-only',
      file + ': use the request fixture instead of raw fetch',
      file + ': do not sniff viewportWidth',
      file + ': do not sniff navigator.userAgent',
      file + ': obsolete SEARCH_TEST_BASE',
    ]);
  });
});

describe('parsed Actions contracts', () => {
  const job = `runs-on: ubuntu-24.04
timeout-minutes: 3
steps:
  - uses: actions/checkout@${'a'.repeat(40)}`;
  const workflow = `permissions: { contents: read }
jobs:
  example:
    ${job.replaceAll('\n', '\n    ')}`;
  test('validates real uses fields in workflows and composite actions, ignoring comments', () => {
    expect(checkWorkflow('example.yml', workflow + '\n# uses: actions/bad@main')).toEqual([]);
    expect(checkWorkflow('example.yml', workflow.replace('a'.repeat(40), 'main'))).toEqual([
      'example.yml: Unpinned action: actions/checkout@main',
    ]);
    expect(
      checkWorkflow('action.yml', 'runs: {using: composite, steps: [{uses: tool/run@v1}]}'),
    ).toEqual(['action.yml: Unpinned action: tool/run@v1']);
    expect(checkWorkflow('ci.yml', 'jobs: [')).toEqual([expect.stringContaining('invalid YAML')]);
    expect(checkWorkflow('ci.yml', 'jobs: 42')).toEqual([
      expect.stringContaining('invalid workflow'),
    ]);
  });
  test('rejects broken needs, scope, runners, permissions and matrices', () => {
    const errors = checkWorkflow(
      'ci.yml',
      workflow
        .replace(
          'example:',
          `verify_contracts:
    needs: [wrong]
    strategy: {matrix: {shard: [1]}}`,
        )
        .replace('ubuntu-24.04', 'ubuntu-latest')
        .replace('minutes: 3', 'minutes: 0'),
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        'ci.yml: verify_contracts.needs must be [stage_preflight]',
        'ci.yml: Unexpected CI job set',
        'ci.yml: Invalid workflow permissions',
        'ci.yml: verify_contracts: expected ubuntu-24.04',
        'ci.yml: verify_contracts: invalid timeout-minutes',
        'ci.yml: Invalid contracts shard matrix',
        'ci.yml: verify_contracts: invalid scope condition',
      ]),
    );
  });
  test('checks every CI branch even when unrelated job definitions are incomplete', () => {
    const errors = checkWorkflow(
      'ci.yml',
      `permissions: {contents: read, actions: read}
jobs:
  stage_preflight: {}
  verify_contracts: {needs: stage_preflight}
  verify_e2e: {needs: stage_preflight, steps: [{run: 'docker run mcr.microsoft.com/playwright'}]}
  verify_lighthouse: {needs: stage_preflight}
  verify_preview: {needs: stage_preflight, permissions: {contents: write}}
  ci_gate: {needs: [verify_lighthouse, stage_preflight, verify_contracts, verify_e2e]}`,
    );
    expect(errors.filter((e) => e.includes('.needs') || e.includes('job set'))).toEqual([]);
    expect(errors).toEqual(
      expect.arrayContaining([
        'ci.yml: stage_preflight: missing command vp run --no-cache quality',
        'ci.yml: Invalid E2E matrix',
        'ci.yml: Invalid Lighthouse matrix',
        'ci.yml: verify_preview: invalid permissions',
        'ci.yml: Use host browsers resolved from the lockfile',
        'ci.yml: ci_gate must evaluate all required results without actions',
      ]),
    );
  });
  test.each([
    ['deploy-site.yml', 'Invalid deployment triggers, defaults or concurrency'],
    ['deploy-site.yml', 'build_site: missing command vp run links:check:ci'],
    [
      'deploy-site.yml',
      'deploy_workers: missing command node scripts/smoke-site.ts --check-headers https://sionrbot.xyz/',
    ],
    ['preview-cleanup.yml', 'Invalid preview cleanup trigger or guard'],
    ['e2e-ai.yml', 'Invalid AI E2E triggers or browser setup'],
    ['update-snapshots.yml', 'Delegate browser installation to ./.github/actions/browsers'],
    ['audit-dependencies.yml', 'Invalid dependency audit options'],
    ['update-dependencies.yml', 'Missing dependency verification: quality'],
  ])('rejects missing contracts in %s (%s)', (file, diagnostic) => {
    expect(checkWorkflow(file, workflow)).toContain(file + ': ' + diagnostic);
  });
});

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

  test.each(['ts', 'js', 'mjs'])(
    'checks direct, computed and destructured browser access in %s',
    async (ext) => {
      const path = 'src/scripts/probe.' + ext;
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
      const errors = await lintAstro(code, path);
      expect(errors).toHaveLength(11);
      expect(errors.every((m) => m.startsWith('site/browser-state:'))).toBe(true);
      expect(
        await lintAstro(
          "void obj.language; void obj.cookie; void 'navigator.language'; // localStorage",
          path,
        ),
      ).toEqual([]);
    },
  );

  test.each(['src/components/common/ThemeToggle.astro', 'src/layouts/BaseLayout.astro'])(
    'only allows direct theme calls in %s',
    async (path) => {
      const good = `<script>localStorage.getItem('theme'); localStorage.removeItem('theme');</script>
    <script is:inline>localStorage.setItem('theme','dark');</script>`;
      expect(await lintAstro(good, path)).toEqual([]);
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
        expect(await lintAstro(`<script is:inline>void ${expr};</script>`, path), expr).toEqual([
          "site/browser-state: Only direct localStorage calls for 'theme' in BaseLayout and ThemeToggle are allowed.",
        ]);
      }
    },
  );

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
