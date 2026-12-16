# Agent notes

Astro 7 + Tailwind CSS v4 + Vite+ static blog.

- Use `vp run dev|build|preview` for Astro scripts (plain `vp dev|build|preview` runs Vite without Astro).
- Run `vp run check` first on a fresh checkout to generate Astro content types.
- Required gate (build-centered, no duplicate Oxlint): `vp run quality && vp run test:unit && vp run test:unit:tz && vp run build && vp run test:build:ci && vp run links:check:ci && vp run lighthouse:ci && vp run audit`.
  - `vp run quality` runs `check`, `vp check` (Oxlint + Oxfmt + tsrs), `lint:astro` (ESLint on `.astro`), and `i18n:check` in one pass.
  - Local `test:build`, `links:check`, `lighthouse`, and `test:e2e:live` tasks depend on `build`; use the `:ci` variants when reusing an existing `dist/`.
- Git `pre-commit` runs `vp staged` via `.vite-hooks/pre-commit` (configured under `staged` in `vite.config.ts`).
- End-to-end and visual verification use `e2e`; read `.agents/skills/e2e/SKILL.md` and `.agents/skills/verify-sionrbot-blog/SKILL.md` before writing or running browser checks.
