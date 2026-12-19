# End-to-end tests

Run these commands from the repository root after `vp install` and `vp run check`.
The default targets are Chromium at 1280×800 (`desktop`) and 360×800 (`narrow`).
Add `--target desktop,narrow,webkit` to isolated suites to include WebKit at 360×800.

## Choose a suite

| Command                                              | What it checks                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| `vp run test:e2e --variant default --strict-cache`   | Search, navigation, themes, accessibility, responsive layout and reading width |
| `vp run test:e2e --variant i18n --strict-cache`      | Language changes, original content, pagination, anchors and error pages        |
| `vp run test:e2e --variant rendering --strict-cache` | Local scrolling of wide content and platform-specific screenshots              |
| `vp run test:e2e:ai --no-cache`                      | Visual legibility of tables, code and math in both themes                      |
| `vp run test:e2e:live --no-cache`                    | The home page and the complete reading journey on the sample site              |
| `vp run test:e2e:reading --no-cache`                 | Just the reading journey, using the standalone configuration                   |

For live model calls, set `GOOGLE_GENERATIVE_AI_API_KEY` in the environment or the root
`.env.e2e`. The browser agents in [agent.ts](agent.ts) use `gemini-4-neon` with high
thinking. The optional `--changed-since` filter uses a separate Google Decisions API
when credentials are present.

## Data and isolation

- The runner builds one read-only site and Pagefind index per isolated variant.
  [posts.ts](fixtures/posts.ts) defines the default and rendering samples. The i18n
  sample is shared with the build tests. Each test gets its own browser context.
- [Browser fixtures](fixtures/) set up only the requested state. Search uses the real
  index for matching and a controlled index for interrupted requests and pagination.
  Layout, screenshots and AI checks share the rendering specimen and font readiness.
- Live runs discover the top-level specs here. Leave `CONTENT_DIR` unset to build
  the sample site in `src/content/`. The reading flow searches for text unique to
  _On Rereading_, changes the interface language and verifies the English original.
  The standalone configuration selects the same spec on port 4322. Live uses 4321.
  Set `APP_URL` to use an existing preview with that content, or use
  `vp run test:e2e:live:ci` to reuse a local `dist/`.
- To check a deployment's console, CSP, search WASM and HTTP status codes without a
  model, run `vp run verify:preview:browser <preview-url>`.

## Focused runs and diagnostics

```sh
vp run test:e2e --variant default --target desktop --list
vp run test:e2e test/E2E/deterministic/default/search.e2e.ts --grep "whitespace-only" --strict-cache
vp run test:e2e --variant rendering --target webkit --exclude-tag visual
vp run test:e2e:reading --target desktop core-reading-flow.e2e.ts
```

`--strict-cache` requires recorded agent actions. After changing an action, run the
affected tests locally with credentials and the default cache settings, review the
generated changes in `.e2e/cache/`, then repeat with `--strict-cache`. Use `--no-cache`
for a fresh model evaluation. Linux CI compares screenshots for all three targets.
macOS has Chromium baselines. Run the WebKit layout check separately as shown above.

See `.e2e/runs/latest/<mode>/<variant>/summary.md` for isolated runs. For failures,
inspect `results/<test>/trace.md` in the run or target directory. Add `--archive`
to preserve separate runs. Live reports use `.e2e/summary.md` and standalone reports
use `test/E2E/.e2e/summary.md`.
