import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, test } from 'vite-plus/test';
import eslintConfig from '../../../eslint.config.js';
import { analytics } from '../../../src/config';
import { projectRoot } from '../../support/build-fixture';

function walkFiles(dir: string, base = dir): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(full, base));
    } else if (entry.isFile()) {
      files.push(relative(base, full).replace(/\\/g, '/'));
    }
  }
  return files.toSorted();
}

function extractCssBlock(css: string, header: RegExp): string {
  const match = header.exec(css);
  if (!match) throw new Error(`CSS block not found: ${header}`);
  const start = css.indexOf('{', match.index);
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start + 1, i);
    }
  }
  throw new Error(`Unclosed CSS block: ${header}`);
}

function parseColorTokens(block: string): Record<string, string> {
  const clean = block.replace(/\/\*[\s\S]*?\*\//g, '');
  const tokens: Record<string, string> = {};
  for (const [, name, value] of clean.matchAll(/(--color-[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens[name] = value.trim();
  }
  return tokens;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(firstHex: string, secondHex: string): number {
  const [lighter, darker] = [relativeLuminance(firstHex), relativeLuminance(secondHex)].sort(
    (a, b) => b - a,
  );
  return (lighter + 0.05) / (darker + 0.05);
}

describe('repository structural invariants', () => {
  test('package.json contains no UI framework islands and root has no tailwind.config.*', () => {
    const pkg = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const installed = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ]);
    const forbiddenFrameworks = [
      '@astrojs/react',
      '@astrojs/vue',
      '@astrojs/svelte',
      '@astrojs/solid-js',
      '@astrojs/preact',
      '@astrojs/alpinejs',
      '@astrojs/lit',
      'react',
      'react-dom',
      'vue',
      'svelte',
      'solid-js',
      'preact',
    ];
    for (const name of forbiddenFrameworks) {
      expect(installed.has(name), `forbidden UI framework: ${name}`).toBe(false);
    }

    const rootEntries = readdirSync(projectRoot);
    expect(rootEntries.filter((name) => name.startsWith('tailwind.config.'))).toEqual([]);
  });

  test('public/ holds only favicon assets and Cloudflare _headers', () => {
    const publicFiles = walkFiles(join(projectRoot, 'public'));
    expect(publicFiles.length).toBeGreaterThan(0);
    expect(publicFiles).toContain('_headers');
    for (const file of publicFiles) {
      expect(file, `unexpected file in public/: ${file}`).toMatch(
        /^(?:favicon\.(?:ico|svg|png)|_headers)$/u,
      );
    }
  });

  test('src/components/ uses one component per file without barrel index files', () => {
    const componentFiles = walkFiles(join(projectRoot, 'src/components'));
    expect(componentFiles.filter((file) => /(?:^|\/)index\./u.test(file))).toEqual([]);
  });

  test('English and Chinese routes stay in 1-to-1 thin-entrypoint parity backed by src/templates/', () => {
    const pagesDir = join(projectRoot, 'src/pages');
    const allPages = walkFiles(pagesDir);
    const enRoutes = allPages.filter(
      (file) => file.endsWith('.astro') && !file.startsWith('zh/') && !/(?:^|\/)_/u.test(file),
    );
    const zhRoutes = allPages
      .filter((file) => file.startsWith('zh/') && file.endsWith('.astro'))
      .map((file) => file.slice('zh/'.length));

    expect(zhRoutes).toEqual(enRoutes);

    for (const route of [...enRoutes, ...zhRoutes.map((file) => `zh/${file}`)]) {
      const source = readFileSync(join(pagesDir, route), 'utf8');
      expect(source, `${route} should delegate to src/templates/`).toMatch(
        /from ['"](?:\.\.\/)+templates\//u,
      );
    }
  });

  test('linked toolchain pins and analytics host configuration stay aligned', () => {
    const pkg = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) as {
      devEngines?: { runtime?: { name?: string; version?: string; onFail?: string } };
      packageManager?: string;
      devDependencies?: Record<string, string>;
    };
    const workspace = readFileSync(join(projectRoot, 'pnpm-workspace.yaml'), 'utf8');

    expect(pkg.devEngines?.runtime?.name).toBe('node');
    expect(pkg.devEngines?.runtime?.version).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(pkg.devEngines?.runtime?.onFail).toBe('error');
    expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/u);
    expect(workspace).toMatch(/^packages:\r?\n  - '\.'\r?\n/u);
    expect(workspace).not.toMatch(/^  - 'workers\//mu);
    expect(workspace).not.toMatch(/^nodeVersion:/mu);
    expect(workspace).not.toMatch(/^runtimeOnFail:/mu);
    expect(workspace).toMatch(/^pmOnFail:\s*ignore\s*$/mu);
    expect(pkg.devDependencies?.vite).toBe('catalog:');
    expect(pkg.devDependencies?.['vite-plus']).toBe('catalog:');
    expect(workspace).toMatch(/^\s+vite:\s+npm:@voidzero-dev\/vite-plus-core@/mu);
    expect(workspace).toMatch(/^\s+vite@\*:\s+'catalog:'|^\s+'vite@\*':\s+'catalog:'/mu);
    expect(analytics.host.endsWith('/')).toBe(false);
  });

  test('source files do not perform browser-locale or storage/cookie locale redirects', () => {
    const srcDir = join(projectRoot, 'src');
    const codeFiles = walkFiles(srcDir).filter((file) => /\.(?:astro|ts|js|mjs)$/u.test(file));
    for (const file of codeFiles) {
      const content = readFileSync(join(srcDir, file), 'utf8');
      expect(content, `${file} must not inspect navigator.language(s)`).not.toMatch(
        /\bnavigator\.languages?\b/u,
      );
      expect(content, `${file} must not read or write document.cookie`).not.toMatch(
        /\bdocument\.cookie\b/u,
      );
      expect(content, `${file} must not use sessionStorage`).not.toMatch(/\bsessionStorage\b/u);

      const themeStorageFiles = new Set([
        'layouts/BaseLayout.astro',
        'components/common/ThemeToggle.astro',
      ]);
      if (!themeStorageFiles.has(file)) {
        expect(content, `${file} must not access localStorage`).not.toMatch(/\blocalStorage\b/u);
      } else {
        const allAccesses = [...content.matchAll(/\blocalStorage\b/gu)];
        const allowedThemeAccesses = [
          ...content.matchAll(/\blocalStorage\.(?:getItem|setItem|removeItem)\(\s*['"]theme['"]/gu),
        ];
        expect(
          allowedThemeAccesses.length,
          `${file} localStorage access must stay restricted to the 'theme' key`,
        ).toBe(allAccesses.length);
      }
    }
  });

  function extractRelativeMarkdownLinks(markdown: string): string[] {
    const withoutCode = markdown
      .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gmu, '')
      .replace(/`[^`\n]+`/g, '');
    const rawTargets = [
      ...[
        ...withoutCode.matchAll(
          /!?\[[^\]]*\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/gu,
        ),
      ].map((match) => match[1]!),
      ...[...withoutCode.matchAll(/^\[[^\]]+\]:\s*(<[^>\n]+>|\S+)/gmu)].map((match) => match[1]!),
    ];
    const relativeTargets: string[] = [];
    for (const raw of rawTargets) {
      const unwrapped = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw;
      const target = unwrapped.split('#')[0]!.split('?')[0]!;
      if (!target || /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/iu.test(target)) continue;
      relativeTargets.push(target);
    }
    return relativeTargets;
  }

  test('relative markdown links in surviving docs resolve to existing files in the repo', () => {
    const ignoredDirs = new Set([
      '.git',
      'node_modules',
      'dist',
      '.astro',
      '.cloudflare',
      '.vitest',
      '.e2e',
      '.agents',
    ]);
    const walkMarkdown = (dir: string, base = dir): string[] => {
      const files: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (ignoredDirs.has(entry.name)) continue;
          const relDir = relative(base, join(dir, entry.name)).replace(/\\/g, '/');
          if (relDir === 'tests/test-results') continue;
          files.push(...walkMarkdown(join(dir, entry.name), base));
        } else if (entry.isFile() && entry.name.endsWith('.md')) {
          const rel = relative(base, join(dir, entry.name)).replace(/\\/g, '/');
          if (rel !== 'CHANGELOG.md') files.push(rel);
        }
      }
      return files.toSorted();
    };

    const markdownFiles = walkMarkdown(projectRoot);
    expect(markdownFiles).toContain('AGENTS.md');
    expect(markdownFiles).toContain('README.md');
    expect(markdownFiles).toContain('THIRD-PARTY-NOTICES.md');

    const rootPrefix = `${resolve(projectRoot)}/`;
    const broken: string[] = [];
    for (const file of markdownFiles) {
      const fullPath = join(projectRoot, file);
      const content = readFileSync(fullPath, 'utf8');
      for (const target of extractRelativeMarkdownLinks(content)) {
        const resolved = resolve(dirname(fullPath), decodeURIComponent(target));
        if (!resolved.startsWith(rootPrefix) || !existsSync(resolved)) {
          broken.push(`${file} -> ${target}`);
        }
      }
    }
    expect(broken).toEqual([]);

    // Regression probe: catches broken relative targets while ignoring code blocks and external URLs.
    expect(
      extractRelativeMarkdownLinks(`
See [MIT](LICENSE), [ADR](docs/adr/001.md#L10), [Web](https://example.com), [Top](#top), and \`[Code](missing.md)\`.
\`\`\`md
[Fenced](also-ignored.md)
\`\`\`
[ref]: ./missing-ref.md "Title"
`),
    ).toEqual(['LICENSE', 'docs/adr/001.md', './missing-ref.md']);
  });
});

describe('design system, typography, and self-hosted asset invariants', () => {
  const cssPath = join(projectRoot, 'src/styles/global.css');
  const css = readFileSync(cssPath, 'utf8');
  const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  test('@theme and .dark declare matching hex color tokens meeting WCAG AA (4.5:1) contrast', () => {
    const requiredTokens = [
      '--color-background',
      '--color-foreground',
      '--color-muted',
      '--color-border',
      '--color-primary',
    ] as const;

    const light = parseColorTokens(extractCssBlock(cssWithoutComments, /@theme\s*\{/u));
    const dark = parseColorTokens(extractCssBlock(cssWithoutComments, /\.dark\s*\{/u));

    for (const [mode, tokens] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      for (const token of requiredTokens) {
        expect(tokens[token], `${mode} ${token}`).toMatch(/^#[0-9a-f]{6}$/iu);
      }
      for (const foreground of [
        '--color-foreground',
        '--color-muted',
        '--color-primary',
      ] as const) {
        expect(
          contrastRatio(tokens[foreground], tokens['--color-background']),
          `${mode} contrast for ${foreground}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    expect(cssWithoutComments).toContain('@custom-variant dark (&:where(.dark, .dark *));');
    expect(extractCssBlock(cssWithoutComments, /\bhtml\s*\{/u)).toMatch(/overflow-x:\s*clip\s*;/u);
  });

  function splitTopLevelCommas(selectorList: string): string[] {
    const parts: string[] = [];
    let current = '';
    let parenDepth = 0;
    let bracketDepth = 0;
    for (let i = 0; i < selectorList.length; i += 1) {
      const char = selectorList[i];
      if (char === '(') parenDepth += 1;
      else if (char === ')') parenDepth -= 1;
      else if (char === '[') bracketDepth += 1;
      else if (char === ']') bracketDepth -= 1;
      else if (char === ',' && parenDepth === 0 && bracketDepth === 0) {
        const trimmed = current.trim();
        if (trimmed) parts.push(trimmed);
        current = '';
        continue;
      }
      current += char;
    }
    const trailing = current.trim();
    if (trailing) parts.push(trailing);
    return parts;
  }

  function findUnguardedProseSelectors(stylesheet: string): string[] {
    const clean = stylesheet.replace(/\/\*[\s\S]*?\*\//g, '');
    const headers: string[] = [];
    let buffer = '';

    for (let i = 0; i < clean.length; i += 1) {
      const char = clean[i];
      if (char === '{') {
        const header = buffer.trim().replace(/\s+/g, ' ');
        if (header && !header.startsWith('@')) headers.push(header);
        buffer = '';
      } else if (char === '}' || char === ';') {
        buffer = '';
      } else {
        buffer += char;
      }
    }

    const exempt = new Set([
      '.prose',
      '.prose > :first-child',
      '.prose.drop-cap:not(:lang(ko)) > p:first-child::first-letter',
    ]);
    const unguarded: string[] = [];
    for (const header of headers) {
      for (const selector of splitTopLevelCommas(header)) {
        if (!/(?:^|[\s,])\.prose\b/u.test(selector) || exempt.has(selector)) continue;
        if (!/:not\(:where\([^)]*\.not-prose \*/u.test(selector)) {
          unguarded.push(selector);
        }
      }
    }
    return unguarded;
  }

  test('every descendant .prose rule across the entire stylesheet guards against .not-prose', () => {
    expect(findUnguardedProseSelectors(css)).toEqual([]);

    // Regression probes: top-level rules, second @layer blocks, and comma-separated selectors.
    expect(
      findUnguardedProseSelectors(`
        /* comment with } brace */
        .prose aside.editorial-note { color: var(--color-muted); }
        @layer components {
          .prose p:not(:where(.not-prose, .not-prose *)) { margin: 0; }
        }
        @layer components {
          .prose aside.editorial-note:not(:where(.not-prose, .not-prose *)),
          .prose aside.editorial-note p { font-size: 0.9em; }
        }
      `),
    ).toEqual(['.prose aside.editorial-note', '.prose aside.editorial-note p']);
  });

  test('fonts and stylesheets are self-hosted and attributed in THIRD-PARTY-NOTICES.md', () => {
    expect(cssWithoutComments).not.toMatch(/@import\s+(?:url\(\s*)?['"]?https?:\/\//iu);
    expect(cssWithoutComments).not.toMatch(/url\(\s*['"]?https?:\/\//iu);

    const fontUrls = [
      ...cssWithoutComments.matchAll(/url\(\s*['"]?([^'")\s]+\.woff2)['"]?\s*\)/gu),
    ].map((match) => match[1]!);
    expect(fontUrls.length).toBeGreaterThan(0);

    const fontsDir = resolve(projectRoot, 'src/assets/fonts');
    for (const fontUrl of fontUrls) {
      const resolved = resolve(dirname(cssPath), fontUrl);
      expect(resolved.startsWith(`${fontsDir}/`), fontUrl).toBe(true);
      expect(existsSync(resolved), `missing font file: ${fontUrl}`).toBe(true);
    }

    const notices = readFileSync(join(projectRoot, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    const licenseFiles = readdirSync(fontsDir).filter((name) => /^OFL-.*\.txt$/u.test(name));
    expect(licenseFiles.length).toBeGreaterThan(0);
    for (const license of licenseFiles) {
      expect(notices, `missing attribution for ${license}`).toContain(license);
    }
  });
});

describe('Astro ESLint invariant rule regressions', () => {
  const eslint = new ESLint({
    cwd: projectRoot,
    overrideConfigFile: true,
    overrideConfig: eslintConfig as never,
  });

  async function lintAstro(code: string, relativePath: string) {
    const [result] = await eslint.lintText(code, { filePath: join(projectRoot, relativePath) });
    return result!.messages.map((message) => `${message.ruleId}: ${message.message}`);
  }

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

  test('allows opt-in external analytics scripts only inside Analytics.astro while keeping base rules active', async () => {
    const validAnalytics = `---
const id = 'example.com';
---
<script is:inline defer src={\`https://plausible.io/js/script.js\`} data-domain={id}></script>
`;
    expect(await lintAstro(validAnalytics, 'src/components/common/Analytics.astro')).toEqual([]);

    const badAnalytics = `---
---
<img src="/pixel.gif" class="bg-[#000]" />
`;
    const errors = await lintAstro(badAnalytics, 'src/components/common/Analytics.astro');
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('raw <img>'),
        expect.stringContaining('arbitrary hex classes'),
      ]),
    );
  });
});
