import type { FixturePost } from '../../../tests/support/build-fixture.ts';

export const defaultChineseSearchTerm = '寒蝉效应';
export const defaultChineseSearchDateZh = '2026年10月13日';

export const defaultChinesePost: FixturePost = {
  id: 'zh-reading-essay',
  title: '自由计算与长文本阅读',
  description: '用于固定验证中文排版尺度、搜索高亮与页面滚动锁定的测试文章。',
  pubDate: '2026-10-13',
  lang: 'zh-Hans',
  tags: ['开源'],
  body: [
    '自由软件可以保护隐私，也让读者拥有在自己机器上检验规则的能力。当表达环境长期处于注视之下，人们会下意识收敛声音，法学里把这种现象称为寒蝉效应，这也是公开讨论需要稳定边界的原因。',
    ...Array.from(
      { length: 14 },
      (_, index) =>
        `## 第 ${index + 1} 节\n\n这段中文测试正文用于验证窄屏与桌面端都能产生足够的页面滚动高度，同时保持每行字数在舒适阅读尺度之内，不随界面语言切换而改变原文排版宽度。`,
    ),
  ].join('\n\n'),
};

export const defaultEnglishSearchTerm = 'newsletter';

export const defaultEnglishPost: FixturePost = {
  id: 'en-reading-essay',
  title: 'The Unhurried Newsletter',
  description: 'A fixed English essay for layout, search, and reading-measure checks.',
  pubDate: '2026-09-15',
  lang: 'en',
  tags: ['reading'],
  body: [
    'An unhurried newsletter arrives when there is something worth reading rather than on an automated cadence. Keeping paragraphs balanced makes long English essays calm to scan across narrow and desktop viewports alike.',
    'Every line should reflow cleanly when readers double their base font size, keeping the opening paragraphs visible on the first screen without horizontal overflow.',
  ].join('\n\n'),
};

export const defaultTypographyPost: FixturePost = {
  id: 'typography-specimen',
  title: 'A Typography Specimen',
  description: 'A fixed English article with tags, tables, and fenced code blocks.',
  pubDate: '2026-08-01',
  lang: 'en',
  tags: ['typography'],
  body: `Typography rewards patience and clear hierarchy across headings, paragraphs, tables, and code snippets so that technical notes remain easy to read on every viewport width.

| Property | Value |
| --- | --- |
| Measure | Balanced reading width with local table scrolling when needed |

\`\`\`ts
export const measure = 'readable-across-viewports';
\`\`\`
`,
};

export const readingPosts = [defaultChinesePost, defaultEnglishPost] as const;
export const defaultE2EPosts = [...readingPosts, defaultTypographyPost] as const;

const longValue = 'unbroken_content_'.repeat(30);

export const renderingPost: FixturePost = {
  id: 'e2e-rendering',
  title: 'E2E rendering specimen',
  description: 'Wide content for browser regression tests.',
  pubDate: '2020-01-01',
  tags: ['E2E'],
  body: `## Wide table

| Identifier | Value |
| --- | --- |
| Wide row | ${longValue} |

## Long code

\`\`\`text
${longValue}
\`\`\`

## Wide equation

$$
${Array.from({ length: 50 }, (_, index) => `x_{${index}}`).join(' + ')} = 0
$$

## Reading checklist

- [x] Read the article
- [ ] Subscribe later`,
};
