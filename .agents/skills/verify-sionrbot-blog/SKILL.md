---
name: verify-sionrbot-blog
description: Runs the fast-to-full verification loop for sionrbot-blog using Vite+, e2e CLI/MCP, deterministic visual baselines, and e2e explore charters. Use when verifying UI, layout, search, i18n, theme, form, or typography changes in this repo.
---

# Verifying sionrbot-blog

Run the cheapest layer that catches the risk first, then escalate to browser and visual proof.

## 1. Fast static gate (always required)

```bash
vp run quality && vp run test:unit && vp run test:property && vp run test:unit:tz && vp run build
```

## 2. Deterministic browser verification (`e2e`)

Specs, browser fixtures, snapshots and runner code live under `test/E2E/`. All variants build an isolated static preview fixture and run in parallel (`desktop` `1280x800` and `narrow` `360x800` by default). Viewport/engine-specific tests route by tags (`desktop-only`, `narrow-only`, `desktop-or-webkit`) automatically via `test/E2E/support/run-e2e.ts` rather than runtime sniffing:

```bash
# Inner loop: run only tests affected since origin/main (deterministic area filter + Google gemini-decision-1 when GOOGLE_GENERATIVE_AI_API_KEY is set)
vp run test:e2e --changed-since origin/main

# Iterate on one failing test quickly
vp run test:e2e test/E2E/deterministic/default/search.e2e.ts --grep "whitespace-only" --action-timeout 5000 --retries 0

# Rerun only failures from the previous run
vp run test:e2e --last-failed

# Full variant suites (add --target desktop,narrow,webkit to match CI)
vp run test:e2e --variant default
vp run test:e2e --variant i18n
vp run test:e2e --variant rendering
```

On failure, read `summary.md` in `.e2e/runs/latest/deterministic/<variant>/` and the failed test’s `results/<test>/trace.md` under that directory or its target subdirectory.

## 3. Visual regression checks

- **Deterministic pixel baselines (`toHaveScreenshot`)**:
  ```bash
  vp run test:e2e --variant rendering --tag visual
  # Update local macOS baselines after an intentional visual change:
  vp run test:e2e --variant rendering --tag visual --update-snapshots
  ```
  Linux CI baselines (`*-linux.png`) must be generated on Ubuntu via the `Update E2E snapshots` manual workflow (`.github/workflows/update-snapshots.yml`) and committed alongside tests.
- **AI vision legibility checks** (requires `GOOGLE_GENERATIVE_AI_API_KEY` in `.env.e2e`):
  ```bash
  vp exec e2e doctor --check-model
  vp run test:e2e:ai
  ```

## 4. Live UI inspection over `e2e mcp`

Run `vp run test:e2e:reading` for just the reader journey or `vp run test:e2e:live` for all top-level specs. Both build the sample site. The agent uses Gemini 4 Neon with high thinking and reads `GOOGLE_GENERATIVE_AI_API_KEY` from the environment or the root `.env.e2e` file.

`e2e.config.ts` exposes `desktop` (`1280x800`) and `narrow` (`360x800`) sharing one `http://127.0.0.1:4321` preview server (`reuseExisting: true`).

- Check both `desktop` and `narrow` (`360px` has zero horizontal overflow).
- Check both light and dark modes (`browser.emulateMedia({ colorScheme: 'dark' })` and the `Toggle dark mode` button).
- Use `/styleguide` (dev-only route) to inspect typography, prose rules, tables, code blocks, and KaTeX math in one screen.
- Remember dev search reuses `dist/pagefind/` from the last `vp run build`.

## 5. Exploratory QA (`e2e explore`)

Use `e2e.config.ts` with `--agent explore` (40-step budget) against a running app or dev server:

```bash
# Diff-focused exploration before opening a PR
vp exec e2e explore --agent explore --changed-since origin/main --target desktop
```

Feature-map charters for bug bashes:

| Area                 | Target              | Charter                                                                                                                                                                                                 |
| -------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reading & typography | `desktop`, `narrow` | `Starting at /styleguide and an article page, check light and dark mode typography, tables, code blocks, and math for clipping, overlap, or horizontal page overflow.`                                  |
| Search dialog        | `desktop`, `narrow` | `Starting at /, open Search, test Chinese and English queries, empty/no-match queries, arrow-key navigation, Escape/backdrop dismissal, and focus restoration.`                                         |
| Bilingual i18n       | `desktop`, `narrow` | `Starting at /articles/, switch between English and 简体中文 across list, tag, pagination, article, and 404 pages; verify UI language follows the URL while article prose keeps its original language.` |
| Theme persistence    | `desktop`           | `Starting at /, toggle dark mode, reload, navigate across pages, and verify toggle aria-pressed and html.dark stay synchronized.`                                                                       |
