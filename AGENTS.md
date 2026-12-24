# Agent notes

Astro 7 + Tailwind CSS v4 + Vite+ static blog.

- Repository maintains a single `main` branch. `release-please.yml` manages repository tags, GitHub Releases, and `CHANGELOG.md` on `main` without deploying the site.
- Production articles (`blog/`) and `pages/about.mdx` live in the standalone content repository (`../sionrbot-content` locally, `sionrbot-studio/content` remotely) and are injected at build time via `CONTENT_DIR`. `src/content/` keeps minimal fixture content for local dev, build contracts, Lighthouse, and E2E verification.
- Manage the standalone content collection with `vp run content <init|list|status|new|check|unpublish|republish|delete|publish>`.
- Production site assembly runs via `.github/workflows/deploy-site.yml` (default `code_ref=latest` stable release tag + `content_ref=main`).
- Use `vp run dev|build|preview` for Astro scripts (plain `vp dev|build|preview` runs Vite without Astro).
- Run `vp run check` first on a fresh checkout to generate Astro content types.
- Required gate (build-centered, no duplicate Oxlint): `vp run quality && vp run test:unit && vp run test:property && vp run test:unit:tz && vp run build && vp run test:integration:ci && vp run links:check:ci && vp run lighthouse:ci && vp run audit`.
  - `vp run quality` runs `check`, `vp check` (Oxlint + Oxfmt + tsrs), `lint:astro` (ESLint on `.astro` and `src/` browser-state rules), `i18n:check`, `content check --dir src/content`, `verify-release-pins.ts`, and `verify-static-invariants.ts` in one pass.
  - Tests live under a unified `test/` tree: `test/unit/`, `test/property/`, `test/integration/`, `test/E2E/`, `test/fixtures/`, and `test/support/` (reports write to `test/test-results/`).
  - Local `test:integration` (aliased as `test:build`), `links:check`, `lighthouse`, and `test:e2e:live` tasks depend on `build`; use the `:ci` variants (`test:integration:ci` / `test:build:ci`, `links:check:ci`, `lighthouse:ci`) when reusing an existing `dist/`.
- Git `pre-commit` runs `vp staged` via `.vite-hooks/pre-commit` (configured under `staged` in `vite.config.ts`).
- End-to-end and visual verification use `e2e`; read `.agents/skills/e2e/SKILL.md` and `.agents/skills/verify-sionrbot-blog/SKILL.md` before writing or running browser checks.
