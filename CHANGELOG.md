# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Versions 1.0.0–1.4.1 below describe the upstream
[Pilcrow theme](https://github.com/ondelva/astro-theme-pilcrow/releases).
Sionrbot personal blog's own releases start at 1.5.0; upstream tags and releases are not republished here.

## [1.14.2](https://github.com/sionrbot-studio/blog/compare/v1.14.1...v1.14.2) (2026-12-28)

### Bug Fixes

- **audit:** resolve 19 verified parser, security, and runtime bugs ([#264](https://github.com/sionrbot-studio/blog/issues/264)) ([2794956](https://github.com/sionrbot-studio/blog/commit/279495602df9d7afe93335405da72e38aff5d769))
- **deploy:** add deploy manifest freshness smoke, previous-version tracking, and instant rollback ([#275](https://github.com/sionrbot-studio/blog/issues/275)) ([c857558](https://github.com/sionrbot-studio/blog/commit/c8575580ef21f3b5148713cc4879c2a8cbd05672))

## [1.14.1](https://github.com/sionrbot-studio/blog/compare/v1.14.0...v1.14.1) (2026-12-24)

### Bug Fixes

- **deps:** update vulnerable dependencies ([#256](https://github.com/sionrbot-studio/blog/issues/256)) ([2dee010](https://github.com/sionrbot-studio/blog/commit/2dee010f0cd2966d1ad49b6219a3c9a56557021a))

## [1.14.0](https://github.com/sionrbot-studio/blog/compare/v1.13.0...v1.14.0) (2026-12-17)

### Features

- **release:** decouple content collection and simplify to main-only releases ([#252](https://github.com/sionrbot-studio/blog/issues/252)) ([3f66c99](https://github.com/sionrbot-studio/blog/commit/3f66c995327d61807c898fc25ef2702667d92c75))

### Bug Fixes

- **deps:** update vulnerable dependencies ([#245](https://github.com/sionrbot-studio/blog/issues/245)) ([72a2868](https://github.com/sionrbot-studio/blog/commit/72a28686ce1b2bae2f2aa68fd693c7b8104dc073))

## [1.13.0](https://github.com/sionrbot-studio/blog/compare/v1.12.1...v1.13.0) (2026-12-17)

### Features

- **site:** remove contact form and unimplemented template stubs ([#248](https://github.com/sionrbot-studio/blog/issues/248)) ([af6ce44](https://github.com/sionrbot-studio/blog/commit/af6ce4491863e9199bb15d1a3b22294dcfe97cd6))

### Performance Improvements

- **ci:** add ci_gate aggregator, scope PR previews, and add Lighthouse sharding ([#246](https://github.com/sionrbot-studio/blog/issues/246)) ([09b15c0](https://github.com/sionrbot-studio/blog/commit/09b15c02eca2ba59b764d567bcbb9dd822c1307f))
- **ci:** consolidate preflight, shard Lighthouse 4x, and add release fast-path ([#247](https://github.com/sionrbot-studio/blog/issues/247)) ([dcc7949](https://github.com/sionrbot-studio/blog/commit/dcc794958073003bb7f2797acfda83b6f028a612))

## [1.12.1](https://github.com/sionrbot-studio/blog/compare/v1.12.0...v1.12.1) (2026-12-16)

### Bug Fixes

- **deps:** update vulnerable dependencies ([#234](https://github.com/sionrbot-studio/blog/issues/234)) ([572a1a1](https://github.com/sionrbot-studio/blog/commit/572a1a1ff085ce721763d7f9d2e4f295f8b0801f))

### Performance Improvements

- **ci:** eliminate serial gates, balance shards, and fix cache misses ([#223](https://github.com/sionrbot-studio/blog/issues/223)) ([f0d5083](https://github.com/sionrbot-studio/blog/commit/f0d50838cf6e1528254efb9b8863bc41682bfafb))
- **ci:** run all WebKit browser shards natively on ubuntu-24.04 host ([#238](https://github.com/sionrbot-studio/blog/issues/238)) ([4c675d8](https://github.com/sionrbot-studio/blog/commit/4c675d8414c66b6b945b5d1ed4560360a0fbc67a))

## [1.12.0](https://github.com/sionrbot-studio/blog/compare/v1.11.0...v1.12.0) (2026-12-13)

### Features

- **blog:** add reading time mdast plugin and bilingual display ([#218](https://github.com/sionrbot-studio/blog/issues/218)) ([6a9cf42](https://github.com/sionrbot-studio/blog/commit/6a9cf428cad71f88c49de37b35e9d0a4964c6c2b))

### Bug Fixes

- **contact:** preserve site base path and locale in Worker back link ([#196](https://github.com/sionrbot-studio/blog/issues/196)) ([92e3d00](https://github.com/sionrbot-studio/blog/commit/92e3d00b73938ea5e20c7901250df2e7ac396bbc))
- **deps:** update minimatch to 11.0.10 and ws to 8.23.1 ([#197](https://github.com/sionrbot-studio/blog/issues/197)) ([7f80ec7](https://github.com/sionrbot-studio/blog/commit/7f80ec7274b5aebe28355f87a13603b7663a0455))

## [1.11.0](https://github.com/sionrbot-studio/blog/compare/v1.10.2...v1.11.0) (2026-12-02)

### Features

- **contact:** switch contact form to Cloudflare Worker with Email Routing ([#192](https://github.com/sionrbot-studio/blog/issues/192)) ([413c78c](https://github.com/sionrbot-studio/blog/commit/413c78cccb1a4d5bcf9fc20a0d208ae9c6f2ff6b))

### Bug Fixes

- **deps:** update cross-spawn to 7.1.2 for GHSA-ghv9-86vm-4v8m ([#189](https://github.com/sionrbot-studio/blog/issues/189)) ([5ab0a9e](https://github.com/sionrbot-studio/blog/commit/5ab0a9efb454d52375ce4e211f24b6d35d003558))

## [1.10.2](https://github.com/sionrbot-studio/blog/compare/v1.10.1...v1.10.2) (2026-11-19)

### Bug Fixes

- **release:** verify the Pages artifact at both live sites ([#138](https://github.com/sionrbot-studio/blog/issues/138)) ([4772c25](https://github.com/sionrbot-studio/blog/commit/4772c25a8986d1569a80bcd867a59f22c7733dcc))
- **search:** lock page scrolling while the dialog is open ([#137](https://github.com/sionrbot-studio/blog/issues/137)) ([991dd98](https://github.com/sionrbot-studio/blog/commit/991dd98d109c4c2ecea078e5d4317d89097dc03e))

## [1.10.1](https://github.com/sionrbot-studio/blog/compare/v1.10.0...v1.10.1) (2026-11-18)

### Bug Fixes

- **release:** migrate Workers builds to Cloudflare CLI v1 output ([#108](https://github.com/sionrbot-studio/blog/issues/108)) ([26a2b2f](https://github.com/sionrbot-studio/blog/commit/26a2b2fb7b799871d82a7300982f3d802428be09))
- **search:** restore modal opener focus in Safari ([#107](https://github.com/sionrbot-studio/blog/issues/107)) ([20a40eb](https://github.com/sionrbot-studio/blog/commit/20a40eb6b76ad4c53891b2708c79289412d30e65))

## [1.10.0](https://github.com/sionrbot-studio/blog/compare/v1.9.1...v1.10.0) (2026-11-12)

### Features

- separate release promotion and content deployment ([#91](https://github.com/sionrbot-studio/blog/issues/91)) ([203e1f4](https://github.com/sionrbot-studio/blog/commit/203e1f4570d306737c1b612e5f6ae08f7d2fa007))

## [1.9.1](https://github.com/sionrbot-studio/blog/compare/v1.9.0...v1.9.1) (2026-11-12)

### Bug Fixes

- simplify localized search empty state ([#89](https://github.com/sionrbot-studio/blog/issues/89)) ([bdac405](https://github.com/sionrbot-studio/blog/commit/bdac405f3e804abb48be775b95bb75b9d0b8bcf1))

## [1.9.0](https://github.com/sionrbot-studio/blog/compare/v1.8.7...v1.9.0) (2026-11-11)

### Features

- replace search pages with a global dialog ([#76](https://github.com/sionrbot-studio/blog/issues/76)) ([9c2a5be](https://github.com/sionrbot-studio/blog/commit/9c2a5be58ccd8cc1d93c6813ff07e121d366f100))

## [1.8.7](https://github.com/sionrbot-studio/blog/compare/v1.8.6...v1.8.7) (2026-11-11)

### Bug Fixes

- align article index with homepage content column ([#74](https://github.com/sionrbot-studio/blog/issues/74)) ([b5d08a5](https://github.com/sionrbot-studio/blog/commit/b5d08a53f78706134c0a10b28cb9f07d27817cf4))

## [1.8.6](https://github.com/sionrbot-studio/blog/compare/v1.8.5...v1.8.6) (2026-11-11)

### Bug Fixes

- unify article lists and improve bilingual reading layout ([#72](https://github.com/sionrbot-studio/blog/issues/72)) ([a8c3c6d](https://github.com/sionrbot-studio/blog/commit/a8c3c6d73e6b77f80bedb5ae430b9521069f2825))

## [1.8.5](https://github.com/sionrbot-studio/blog/compare/v1.8.4...v1.8.5) (2026-11-11)

### Bug Fixes

- **release:** recover retired candidates without replaying history ([#70](https://github.com/sionrbot-studio/blog/issues/70)) ([bf4c4d1](https://github.com/sionrbot-studio/blog/commit/bf4c4d1eb9600ab4648d16298484c45b2b3c1caa))

## [1.8.4](https://github.com/sionrbot-studio/blog/compare/v1.8.2...v1.8.4) (2026-11-11)

### Bug Fixes

- preserve merge SHA in release API responses ([#68](https://github.com/sionrbot-studio/blog/issues/68)) ([cbb3397](https://github.com/sionrbot-studio/blog/commit/cbb3397fab82769f597521143ab2b6da07bb2ec3))

### Refactoring

- cut over CI and fixed-source release workflows ([#66](https://github.com/sionrbot-studio/blog/issues/66)) ([b104d29](https://github.com/sionrbot-studio/blog/commit/b104d299289c8a2d3b4a5ca7ad3214b20d6c702d))
- prepare fixed-source release and deployment smoke ([#65](https://github.com/sionrbot-studio/blog/issues/65)) ([1355412](https://github.com/sionrbot-studio/blog/commit/13554126fe16341ddcdd09ebc212b43c9629ca56))
- separate business and tooling test ownership ([#61](https://github.com/sionrbot-studio/blog/issues/61)) ([b4d49ed](https://github.com/sionrbot-studio/blog/commit/b4d49ed3c32b930ae5a8ff768d3bb754a3e1af08))
- separate test contracts and consolidate SEO coverage ([#62](https://github.com/sionrbot-studio/blog/issues/62)) ([9da08d5](https://github.com/sionrbot-studio/blog/commit/9da08d53b349f3504eba103a5da366a819f68dee))
- separate visual checks and connect production path journey ([#64](https://github.com/sionrbot-studio/blog/issues/64)) ([d9bb23d](https://github.com/sionrbot-studio/blog/commit/d9bb23d23f47b5913778f84e6707f47b972842a1))
- simplify isolated build fixtures ([#63](https://github.com/sionrbot-studio/blog/issues/63)) ([017dd75](https://github.com/sionrbot-studio/blog/commit/017dd7512ad5549be61cda86b058f630ea2d0fe3))

## [1.8.3](https://github.com/sionrbot-studio/blog/compare/v1.8.2...v1.8.3) (2026-11-11)

### Refactoring

- cut over CI and fixed-source release workflows ([#66](https://github.com/sionrbot-studio/blog/issues/66)) ([b104d29](https://github.com/sionrbot-studio/blog/commit/b104d299289c8a2d3b4a5ca7ad3214b20d6c702d))
- prepare fixed-source release and deployment smoke ([#65](https://github.com/sionrbot-studio/blog/issues/65)) ([1355412](https://github.com/sionrbot-studio/blog/commit/13554126fe16341ddcdd09ebc212b43c9629ca56))
- separate business and tooling test ownership ([#61](https://github.com/sionrbot-studio/blog/issues/61)) ([b4d49ed](https://github.com/sionrbot-studio/blog/commit/b4d49ed3c32b930ae5a8ff768d3bb754a3e1af08))
- separate test contracts and consolidate SEO coverage ([#62](https://github.com/sionrbot-studio/blog/issues/62)) ([9da08d5](https://github.com/sionrbot-studio/blog/commit/9da08d53b349f3504eba103a5da366a819f68dee))
- separate visual checks and connect production path journey ([#64](https://github.com/sionrbot-studio/blog/issues/64)) ([d9bb23d](https://github.com/sionrbot-studio/blog/commit/d9bb23d23f47b5913778f84e6707f47b972842a1))
- simplify isolated build fixtures ([#63](https://github.com/sionrbot-studio/blog/issues/63)) ([017dd75](https://github.com/sionrbot-studio/blog/commit/017dd7512ad5549be61cda86b058f630ea2d0fe3))

## [1.8.2](https://github.com/sionrbot-studio/blog/compare/v1.8.1...v1.8.2) (2026-11-10)

### Bug Fixes

- publish new release drafts by their creation identity ([#59](https://github.com/sionrbot-studio/blog/issues/59)) ([7e0a3b8](https://github.com/sionrbot-studio/blog/commit/7e0a3b879371f4ff118a2779aa7103f48439cb46))

## [1.8.1](https://github.com/sionrbot-studio/blog/compare/v1.8.0...v1.8.1) (2026-11-10)

### Bug Fixes

- attach deployment assets before publishing immutable releases ([#57](https://github.com/sionrbot-studio/blog/issues/57)) ([45ac4ea](https://github.com/sionrbot-studio/blog/commit/45ac4ea6c7d841caf4d25b7f5b0ef5e6b45cb322))

## [1.8.0](https://github.com/sionrbot-studio/blog/compare/v1.7.2...v1.8.0) (2026-11-10)

### Features

- promote validated release artifacts to production ([#54](https://github.com/sionrbot-studio/blog/issues/54)) ([62fdd17](https://github.com/sionrbot-studio/blog/commit/62fdd1766c5ff02742821fe4275dc4c00dc4d091))

## [1.7.2](https://github.com/sionrbot-studio/blog/compare/v1.7.1...v1.7.2) (2026-11-10)

### Bug Fixes

- unify article routes under articles ([#52](https://github.com/sionrbot-studio/blog/issues/52)) ([c70614a](https://github.com/sionrbot-studio/blog/commit/c70614ab6c7327056c3d464a0ba2484297312ccd))

## [1.7.1](https://github.com/sionrbot-studio/blog/compare/v1.7.0...v1.7.1) (2026-11-09)

### Bug Fixes

- align blog branding and routes with renamed repository ([#44](https://github.com/sionrbot-studio/blog/issues/44)) ([d6a8470](https://github.com/sionrbot-studio/blog/commit/d6a84709d5ebe8838e353f03bcc680fa58f0e50e))

## [1.7.0](https://github.com/sionrbot-studio/blog/compare/v1.6.0...v1.7.0) (2026-11-09)

### Features

- simplify home and refresh personal content ([#42](https://github.com/sionrbot-studio/blog/issues/42)) ([1d09f4d](https://github.com/sionrbot-studio/blog/commit/1d09f4d91a329521c1cb82d4fa7f7ff94302e460))

## [1.6.0](https://github.com/sionrbot-studio/blog/compare/v1.5.1...v1.6.0) (2026-11-09)

### Features

- add bilingual full-text search and freedom article ([#39](https://github.com/sionrbot-studio/blog/issues/39)) ([0278efe](https://github.com/sionrbot-studio/blog/commit/0278efea615851047fe210926a77ee6bd399ec83))

## [1.5.1](https://github.com/sionrbot-studio/blog/compare/v1.5.0...v1.5.1) (2026-11-07)

### Bug Fixes

- **deps:** remediate minimatch pattern amplification ([#33](https://github.com/sionrbot-studio/blog/issues/33)) ([5bd2ed1](https://github.com/sionrbot-studio/blog/commit/5bd2ed1a9d7e7645fcbe131b4cff35af0f6f17e9))

## 1.5.0 (2026-11-05)

### Features

- add English and Simplified Chinese static UI routes ([#11](https://github.com/sionrbot-studio/blog/issues/11)) ([dfa3f2c](https://github.com/sionrbot-studio/blog/commit/dfa3f2ccce7d6fdb8a01faa1a59221032e04c208))
- automate version PRs and gated GitHub releases ([#19](https://github.com/sionrbot-studio/blog/issues/19)) ([c37aa68](https://github.com/sionrbot-studio/blog/commit/c37aa68e99d57fc9aaa7da8f15dbf042a6e27a7a))
- deploy blog to GitHub Pages with project subpath support ([e9f6505](https://github.com/sionrbot-studio/blog/commit/e9f6505ec8932cb4feceffcb7fcb86ee8403bd55))
- replace language links with compact dropdown ([ddd5214](https://github.com/sionrbot-studio/blog/commit/ddd521404df27e9e675ce592cd55a9a9d220f9eb))

### Bug Fixes

- limit Pages deployment to site inputs ([910924e](https://github.com/sionrbot-studio/blog/commit/910924eaeb471fa7115807f4181c9110dedcc9d4))

## [1.4.1] - 2026-10-17

### Added

- Demo builds get a What's new page (this changelog, with links to the demo pages that show each
  feature), linked from the demo bar. Buyer builds are unchanged.

## [1.4.0] - 2026-10-17

### Added

- Math in posts and pages: `$…$` inline and `$$…$$` display, rendered with KaTeX at build time
  (no client-side JS). Chemical equations work through mhchem (`\ce{…}`). The KaTeX stylesheet
  and fonts load only on pages that contain math.
  If an existing post has two dollar amounts in one paragraph (`$20 and $30`), the text between
  them now renders as a formula: escape them as `\$20`. See it in the demo:
  [A Typography Sampler](https://pilcrow-free.ondelva.com/blog/typography-sampler/#math-set-as-math).

## [1.3.1] - 2026-10-14

### Fixed

- With analytics set to GA4, `gtag()` is now on `window`, so your own events can call it (it was a function local to the snippet).
- A wide table in a post scrolls inside a wrapper (`.table-scroll`) instead of having its own display changed, so screen readers still announce it as a table.

## [1.3.0] - 2026-09-23

### Added

- Hungarian UI strings, `src/i18n/hu.ts`. Set `site.locale: 'hu'` to use them.
- Latin Extended font subsets for Newsreader, Inter, and JetBrains Mono. Characters such as `ő`,
  `ű`, `ł`, `ř`, and `ş` now render in the theme fonts instead of falling back to a system font.
  Each subset is its own `@font-face` with a `unicode-range`, so a page only downloads it when it
  uses one of those characters: an English site loads exactly what it did before.

### Fixed

- Adding a language no longer needs a registration step. Every `src/i18n/<locale>.ts` is picked
  up automatically; before, a new file was silently ignored until it was also imported in
  `src/i18n/t.ts`.

## [1.2.3] - 2026-09-23

### Fixed

- `CLAUDE.md`, which is a symlink to `AGENTS.md`, is no longer written into the release
  snapshot. An unzip that ignores the symlink bit — Windows Explorer, 7-Zip — left a broken
  file where the guide should be.

## [1.2.2] - 2026-09-22

### Changed

- The author name is spelled in lowercase — `ondelva` — in `LICENSE`, the footer credit, and
  `docs/customization.md`. Only the spelling changed.

## [1.2.1] - 2026-09-21

### Added

- The footer carries one line crediting the theme, linking to its repository. Delete it if you
  would rather not have it — `docs/customization.md` says where. The Pro edition ships without it.

### Fixed

- The Lighthouse config listed only demo pages, so deleting one failed CI with a 404 that reads
  like a performance problem. `lighthouserc.cjs` now filters the list down to the pages that are
  actually there; restore a page and it is measured again.

## [1.2.0] - 2026-09-21

### Added

- Section components can be embedded in the body of a post or page. Wrap one in
  `<div class="not-prose breakout">` and it keeps the width and look it has on the home page; the
  prose around it stays at the reading measure. `breakout` is a new `@utility` in `global.css`, and
  no section component had to change.

### Fixed

- `.not-prose` now opts a block out of every `.prose` rule. Quotes, tables, list spacing, link
  underlines, and image rounding still leaked through, which restyled a section component embedded
  in a post.

## [1.1.2] - 2026-09-21

### Fixed

- The Lighthouse gate measures each URL three times instead of once. The first URL in the list
  absorbs the runner's cold start, so a page could fail the 95 threshold with the site unchanged.

## [1.1.1] - 2026-09-21

### Fixed

- CI uploads the Lighthouse report when the performance gate fails. `.lighthouseci` is a dotted
  directory, and `upload-artifact` skips hidden files by default, so the report that explains a
  failure was never actually attached.

## [1.1.0] - 2026-09-21

### Added

- Umami as an analytics provider, next to Plausible and GA4. `analytics.host` points a self-hosted
  Plausible or Umami at your own origin; leave it empty for the hosted service. The default is
  still `provider: null`, and a build with nothing set loads no third-party script.
- Deploy buttons for Vercel and Netlify in the README, beside the Cloudflare one.

## [1.0.4] - 2026-09-19

### Fixed

- No more `[astro-icon] Failed to load icons from "src/icons"` warning on every build. `src/icons/` now ships empty, ready for your own SVG icons.

## [1.0.3] - 2026-09-19

### Fixed

- `pnpm install` works with pnpm 9 and older pnpm 10 releases. The project now pins pnpm 10.34.5 instead of pnpm 12, which older pnpm could not read or switch to.

### Changed

- README and `docs/deploy.md` list the required Node.js and pnpm versions.

## [1.0.2] - 2026-09-19

### Changed

- README links to the Pro demo.

## [1.0.1] - 2026-09-17

### Changed

- README links to the Pro checkout page.

## [1.0.0] - 2026-09-17

### Added

- Rubricated drop cap on posts (`blog.dropCap`), serif italic section labels in a hanging left column.
- Blog with tags, pagination, RSS, sitemap, and JSON-LD.
- Home sections: Hero, Recent posts, Features, Newsletter, CTA.
- Pages: About, Contact (Web3Forms), Privacy, Terms, 404.
- Dark mode, self-hosted fonts (Newsreader, Inter, JetBrains Mono), UI strings in English and Korean.
- User docs: `docs/customization.md`, `docs/content.md`, `docs/deploy.md`, and `AGENTS.md`.
