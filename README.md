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

See the [end-to-end test guide](test/E2E/README.md) for browser suites, fixture data, and replay commands.

## Content management

Articles (`blog/`) and the About page (`pages/about.mdx`) are managed independently from code releases via `vp run content`:

```sh
vp run content init                      # Bootstrap ../sionrbot-content
vp run content list                      # List posts and pages
vp run content new my-post --bundle      # Create a new article (or bundle for images)
vp run content check --build             # Validate shared schema, assets, links, and build
vp run content unpublish my-post         # Set draft: true (offline on next publish)
vp run content delete my-post --publish  # Delete article and take it offline
vp run content publish                   # Validate, batch-push content, and deploy with latest stable code tag
```

License: [MIT](LICENSE). Notices: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

<!-- ruleset-verify-probe: multi-commit-1 -->
<!-- ruleset-verify-probe: multi-commit-2 -->
