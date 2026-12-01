# Guide for AI agents

Astro 7 + Tailwind CSS v4 + Vite+ bilingual static blog (`en` at `/`, `zh-Hans` at `/zh/`).

## Commands

```sh
vp install           # pinned pnpm/Node toolchain
vp run dev           # Astro dev server (http://localhost:4321); add --background to daemonize
vp fmt               # Oxfmt (including Astro and Tailwind class sorting)
vp run check         # astro sync + native TypeScript over TS and .astro templates
vp check             # Vite+ formatting, Oxlint, and tsrs type checks
vp run lint          # Oxlint for JS/TS + ESLint for .astro templates
vp run build         # Astro production build -> dist/
vp run preview       # preview dist/
```

- Always use `vp run` for Astro scripts (`dev`, `build`, `preview`); plain `vp dev`/`vp build`/`vp preview` run Vite without Astro.
- Run `vp run check` before `vp check` or `vp run lint` on a fresh checkout so Astro generates content types.
- Manage background dev servers with `vp run astro dev status|logs|stop`.
- Install packages with `vp add` (or `vp exec astro add` for official Astro integrations, without UI framework islands).
- Required gate after any change: `vp run check && vp check && vp run lint && vp run build`.
- After translation changes, also run `vp run i18n:check && vp run test:unit` (use the `x18n` MCP server or `vp exec x18n <cmd> --json`).

## Architecture

- **Configuration**: `src/config.ts` holds all site-specific values (`site`, `nav(t)`, `forms`, `analytics`, `blog`, `seo`).
- **Routes & pages**: thin entries in `src/pages/` and `src/pages/zh/` render shared `src/templates/<Name>.astro`; shared authored pages (`about`, `privacy`, `terms`) live in `src/content/pages/`.
- **Sections**: `src/components/sections/` accept props only (no data fetching). Embed a section inside MDX by wrapping it in `<div class="not-prose breakout">` without modifying the section component.
- **i18n**: URL selects UI locale (`en` or `zh-Hans`); authored content keeps its original language. Components read `useT(Astro.currentLocale)` from `src/i18n/<locale>.ts`; system links use `localizedHref` (`src/i18n/links.ts`).
- **Styling & content**: Tailwind v4 `@theme` tokens and self-hosted `@font-face` live in `src/styles/global.css` (no `tailwind.config.*`). Blog posts live in `src/content/blog/<slug>.mdx`; schema lives in `src/content.config.ts` (keep existing fields; add new ones as optional).

## Invariants & design

- Keep `src/components/ui/` prop signatures backwards-compatible; create a new component for a new contract.
- Build client interactivity with vanilla `<script>` and CSS only (no React/Vue/Svelte islands).
- Store content and brand images in `src/assets/` (only favicon and robots in `public/`) and render them with `<Image>` / `<Picture>` from `astro:assets`.
- Self-host all fonts, scripts, and icons; record every third-party asset in `THIRD-PARTY-NOTICES.md`.
- Guard every `.prose` rule in `src/styles/global.css` with `:not(:where(.not-prose, .not-prose *))` so embedded sections keep their styles.
- Design system: use `@theme` color variables (no arbitrary hex classes); support `dark:` via `html.dark`; stay clean at `360px`; place serif italic `section-label` headings in a `hang` grid; separate blocks with `border-t`/`border-y` and `rounded-xs` controls (rules, not boxes/cards/pills/gradients/glass/heavy shadows); vary section cadence to fit content; write copy in a plain, specific voice; keep one component per file (no barrel `index.ts`).
- Keep project docs evergreen: describe what the project does and how to use or test it; keep run logs and intermediate status in ignored test artifacts or handoff notes.

## Visual checks & staged handoffs

- **Visual changes** (layout, color, typography, dark mode, narrow screens): verify rendered desktop and `360px` light/dark screens via the `e2e` MCP/screenshots or `vp run test:e2e:visual`; start `vp run dev --background` when the user wants a live preview.
- **Multi-stage work**: prefer explicit handoff files in gitignored `.agents/handoffs/` (via the `handoff` skill) over mid-task context compaction, and read structured JSON/file reports instead of dumping raw logs into context.

## Load on demand

| When the task touches                                                     | Read                                                                   |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Site config, color tokens, fonts, home/MDX sections                       | [docs/customization.md](docs/customization.md)                         |
| Blog posts, MDX features, frontmatter schema                              | `src/content.config.ts`, [docs/content.md](docs/content.md)            |
| Language routing, content-language boundary, SEO, x18n scanner limits     | [docs/i18n-spec.md](docs/i18n-spec.md), [tests/I18N.md](tests/I18N.md) |
| Unit, build-contract, timezone, E2E, or visual tests                      | [tests/TESTING.md](tests/TESTING.md)                                   |
| Compiler, mapper, ESLint parser, Playwright, or pnpm/Node dependency pins | [docs/dependencies.md](docs/dependencies.md#review-linked-versions)    |
| Software releases, promotions, or independent content deployments         | [docs/releasing.md](docs/releasing.md)                                 |
| Merging a PR, syncing local branches, or cleaning task branches           | [docs/agents/closeout.md](docs/agents/closeout.md)                     |
| Reading, creating, or organizing GitHub Issues and specs                  | [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)           |
| Triaging issues with canonical labels                                     | [docs/agents/triage-labels.md](docs/agents/triage-labels.md)           |
| Domain terminology or architectural decisions                             | [docs/agents/domain.md](docs/agents/domain.md)                         |
