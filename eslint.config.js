import { relative } from 'node:path';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import astro from 'eslint-plugin-astro';

const HEX_CLASS_RE = /-\[#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\]/;
const CHROME_CLASS_RE =
  /\b(?:bg-(?:gradient|linear|radial|conic)-|(?:backdrop-blur|shadow-(?:md|lg|xl|2xl)|rounded-(?:md|lg|xl|2xl|3xl))\b)/;
const EXTERNAL_URL_RE = /^(?:https?:)?\/\//;
const ROOT_PATH_RE = /^\/(?!\/)/;

const baseAstroRestrictedSyntax = [
  {
    selector: 'JSXOpeningElement[name.name="img"]',
    message: 'Use <Image> or <Picture> from astro:assets instead of raw <img>.',
  },
  {
    selector: 'JSXAttribute[name.type="JSXNamespacedName"][name.namespace.name="client"]',
    message: 'Do not use UI framework islands (client:* directives); use vanilla <script> and CSS.',
  },
  {
    selector: `Literal[value=${HEX_CLASS_RE}]`,
    message: 'Use @theme color tokens from src/styles/global.css instead of arbitrary hex classes.',
  },
  {
    selector: `TemplateElement[value.raw=${HEX_CLASS_RE}]`,
    message: 'Use @theme color tokens from src/styles/global.css instead of arbitrary hex classes.',
  },
  {
    selector: `Literal[value=${CHROME_CLASS_RE}]`,
    message:
      'Follow the editorial design system: use border-t/border-y rules and rounded-xs controls, not gradients, backdrop-blur, heavy shadows, or large radii.',
  },
  {
    selector: `TemplateElement[value.raw=${CHROME_CLASS_RE}]`,
    message:
      'Follow the editorial design system: use border-t/border-y rules and rounded-xs controls, not gradients, backdrop-blur, heavy shadows, or large radii.',
  },
  {
    selector: `JSXOpeningElement[name.name="link"] > JSXAttribute[name.name="href"] > Literal[value=${EXTERNAL_URL_RE}]`,
    message: 'Self-host all fonts and stylesheets instead of linking external URLs.',
  },
  {
    selector: `JSXOpeningElement[name.name="link"] > JSXAttribute[name.name="href"] > JSXExpressionContainer > Literal[value=${EXTERNAL_URL_RE}]`,
    message: 'Self-host all fonts and stylesheets instead of linking external URLs.',
  },
  {
    selector: `JSXOpeningElement[name.name="link"] > JSXAttribute[name.name="href"] > JSXExpressionContainer > TemplateLiteral > TemplateElement:first-child[value.raw=${EXTERNAL_URL_RE}]`,
    message: 'Self-host all fonts and stylesheets instead of linking external URLs.',
  },
  {
    selector: `JSXOpeningElement[name.name="a"] > JSXAttribute[name.name="href"] > Literal[value=${ROOT_PATH_RE}]`,
    message:
      'Use localizedHref() or navigationHref() from src/i18n/links.ts (or withBase() for non-localized assets like /rss.xml) instead of hardcoded root-relative hrefs.',
  },
  {
    selector: `JSXOpeningElement[name.name="a"] > JSXAttribute[name.name="href"] > JSXExpressionContainer > Literal[value=${ROOT_PATH_RE}]`,
    message:
      'Use localizedHref() or navigationHref() from src/i18n/links.ts (or withBase() for non-localized assets like /rss.xml) instead of hardcoded root-relative hrefs.',
  },
  {
    selector: `JSXOpeningElement[name.name="a"] > JSXAttribute[name.name="href"] > JSXExpressionContainer > TemplateLiteral > TemplateElement:first-child[value.raw=${ROOT_PATH_RE}]`,
    message:
      'Use localizedHref() or navigationHref() from src/i18n/links.ts (or withBase() for non-localized assets like /rss.xml) instead of hardcoded root-relative hrefs.',
  },
  {
    selector:
      'VariableDeclarator[init.type="CallExpression"][init.callee.name="useT"]:not([id.name="t"])',
    message:
      'Bind useT(...) to `const t` without destructuring or aliasing so x18n can scan t.key.',
  },
  {
    selector: 'MemberExpression[object.type="CallExpression"][object.callee.name="useT"]',
    message: 'Bind useT(...) to `const t` before reading keys so x18n can scan literal `t.key`.',
  },
  {
    selector:
      'Program:has(CallExpression[callee.name="useT"]) MemberExpression[computed=true][object.name="t"]',
    message: 'Use literal `t.key` property access instead of `t[...]` so x18n can scan usage.',
  },
];

const externalScriptRestrictedSyntax = [
  {
    selector: `JSXOpeningElement[name.name="script"] > JSXAttribute[name.name="src"] > Literal[value=${EXTERNAL_URL_RE}]`,
    message: 'Self-host all scripts instead of loading external URLs.',
  },
  {
    selector: `JSXOpeningElement[name.name="script"] > JSXAttribute[name.name="src"] > JSXExpressionContainer > Literal[value=${EXTERNAL_URL_RE}]`,
    message: 'Self-host all scripts instead of loading external URLs.',
  },
  {
    selector: `JSXOpeningElement[name.name="script"] > JSXAttribute[name.name="src"] > JSXExpressionContainer > TemplateLiteral > TemplateElement:first-child[value.raw=${EXTERNAL_URL_RE}]`,
    message: 'Self-host all scripts instead of loading external URLs.',
  },
];

const themeFiles = new Set([
  'src/layouts/BaseLayout.astro',
  'src/components/common/ThemeToggle.astro',
]);

function propertyName(node) {
  const key = node.property ?? node.key;
  return node.computed || key.type === 'Literal' ? key.value : key.name;
}

function browserObject(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && ['window', 'globalThis'].includes(node.object.name)) {
    return propertyName(node);
  }
}

function isThemeCall(node) {
  const member = node.parent;
  const call = member.parent;
  if (
    member.type !== 'MemberExpression' ||
    member.object !== node ||
    member.computed ||
    member.optional ||
    call.type !== 'CallExpression' ||
    call.callee !== member ||
    call.optional
  )
    return false;
  const method = member.property.name;
  return (
    ['getItem', 'setItem', 'removeItem'].includes(method) &&
    call.arguments.length === (method === 'setItem' ? 2 : 1) &&
    call.arguments[0].type === 'Literal' &&
    call.arguments[0].value === 'theme'
  );
}

const browserState = {
  create(context) {
    const allowTheme = themeFiles.has(
      relative(context.cwd, context.physicalFilename).replaceAll('\\', '/'),
    );
    function check(node, object, key) {
      if (object === 'navigator' && (key === 'language' || key === 'languages')) {
        context.report({ node, message: 'Use the URL locale instead of navigator.' + key + '.' });
      } else if (object === 'document' && key === 'cookie') {
        context.report({ node, message: 'Do not access document.cookie.' });
      } else if (object === 'window' || object === 'globalThis') {
        if (key === 'sessionStorage')
          context.report({ node, message: 'Do not access sessionStorage.' });
        if (key === 'localStorage')
          context.report({
            node,
            message:
              "Only direct localStorage calls for 'theme' in BaseLayout and ThemeToggle are allowed.",
          });
      }
    }
    function checkPattern(pattern, object) {
      for (const prop of pattern.properties) {
        if (prop.type !== 'Property') continue;
        const key = propertyName(prop);
        check(prop, object, key);
        if (
          prop.value.type === 'ObjectPattern' &&
          (object === 'window' || object === 'globalThis')
        ) {
          checkPattern(prop.value, key);
        }
      }
    }
    return {
      Identifier(node) {
        if (node.name !== 'localStorage' && node.name !== 'sessionStorage') return;
        const parent = node.parent;
        if (parent.type === 'MemberExpression' && parent.property === node && !parent.computed)
          return;
        if (parent.type === 'Property' && parent.key === node && !parent.computed) return;
        if (allowTheme && node.name === 'localStorage' && isThemeCall(node)) return;
        check(node, 'globalThis', node.name);
      },
      MemberExpression(node) {
        check(node, browserObject(node.object), propertyName(node));
      },
      ObjectPattern(node) {
        const parent = node.parent;
        const source = parent.type === 'VariableDeclarator' ? parent.init : parent.right;
        if (source) checkPattern(node, browserObject(source));
      },
    };
  },
};

export default defineConfig([
  {
    ignores: [
      'dist/',
      '.astro/',
      '.cloudflare/',
      '**/.cloudflare/',
      'node_modules/',
      'test/test-results/',
      '.vitest/',
      '.e2e/',
    ],
  },
  { files: ['src/**/*.ts'], extends: [tseslint.configs.base] },
  {
    files: ['**/*.astro', '**/*.astro/*.{ts,js}'],
    extends: [tseslint.configs.recommended, astro.configs.recommended],
  },
  {
    files: ['src/**/*.{astro,ts,js,mjs}', 'src/**/*.astro/*.{ts,js}'],
    plugins: { site: { rules: { 'browser-state': browserState } } },
    rules: { 'site/browser-state': 'error' },
  },
  {
    files: ['**/*.astro'],
    rules: {
      'prefer-const': 'error',
      'no-restricted-syntax': [
        'error',
        ...baseAstroRestrictedSyntax,
        ...externalScriptRestrictedSyntax,
      ],
    },
  },
  {
    files: ['src/components/sections/**/*.astro'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'astro:content',
              message:
                'Section components must accept props only and must not fetch content collections.',
            },
          ],
          patterns: [
            {
              group: ['**/utils/posts', '**/utils/posts.*'],
              importNames: ['getPosts'],
              message:
                'Section components must accept props only; pass posts via props (import type { Post } is allowed).',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        {
          name: 'fetch',
          message: 'Section components must accept props only and must not fetch data.',
        },
      ],
    },
  },
]);
