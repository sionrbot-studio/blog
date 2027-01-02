# Sionrbot blog

Personal static blog built with Astro 7, Tailwind CSS v4, and Vite+.

## Local development

```sh
vp install
vp run dev
```

To preview against the standalone content repository (`../sionrbot-content` by default):

```sh
CONTENT_DIR=../sionrbot-content vp run dev
```

Verification commands:

- `vp run verify`: runs the required non-E2E gate (quality, unit, property, time zone, and audit checks, then builds once for production output, integration, link, and Lighthouse checks).
- `vp run verify:e2e`: runs deterministic default, i18n, and rendering E2E suites with `--strict-cache`.

See the [end-to-end test guide](test/E2E/README.md) for browser suites, fixture data, and replay commands.

Every Thursday at 04:17 Asia/Shanghai, [Update toolchain](.github/workflows/update-toolchain.yml) checks pnpm, Vite+ (`vp`), Node.js LTS, the Cloudflare CLI (`cf`), and the E2E suite. It opens a separate pull request for each tool with updates at least 24 hours old. Run `vp run toolchain:check` to check locally.

After a merge, run `git pull --ff-only && vp install --frozen-lockfile`. Run `vp upgrade` separately to update the global CLI.

## Content management

Articles (`blog/`) and the About page (`pages/about.mdx`) are managed separately from the site code via `vp run content`:

```sh
vp run content init                      # Bootstrap ../sionrbot-content
vp run content list                      # List posts and pages
vp run content new my-post --bundle      # Create a new article (or bundle for images)
vp run content check --build             # Validate shared schema, assets, links, and build
vp run content unpublish my-post         # Set draft: true (offline on next publish)
vp run content delete my-post --publish  # Delete article and take it offline
vp run content publish                   # Validate, batch-push content, and deploy with code from main
```

## Deployment

Each push to `main` triggers [deploy-site.yml](.github/workflows/deploy-site.yml). The workflow deploys the pushed commit with content from `main` unless every changed path is a known non-runtime file. Content publishing pins the pushed content commit.

Manual runs default to `code_ref=main` and `content_ref=main`. To rebuild a previous version, choose a tag such as `v1.14.1` or a full commit SHA on `main` at or after that version.

License: [MIT](LICENSE). Notices: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
