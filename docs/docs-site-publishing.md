# Docs Site Publishing

This repo keeps docs site source and product code together.

## Source of truth

- Rule docs: `docs/rules/*.md`
- Static site builder and templates: `site/src/`
- CSS, browser JavaScript, and static assets: `site/public/`
- Public guides: `docs/docker-cache-mount-persistence.md` and `docs/source-import-audit.md`

The site has **no package dependencies**. It uses Bun 1.4.4+ and its built-in
Markdown renderer. There is no framework, generated Markdown copy, or manual
page registry. Do not edit `site/dist/` by hand.

## Build

Build the docs site with:

```sh
bun run docs:build
```

This does:

1. discover every current `docs/rules/*.md` file except `README.md`
2. render the home page, rule index, rule pages, public guides, and `404.html`
3. rewrite local documentation links and generate headings and the sitemap
4. validate internal links, assets, and heading fragments
5. replace `site/dist/` only after the complete build succeeds

Every build reads source files again. A new rule appears automatically in the
index and sitemap. Edits update its content, title, summary, and table of contents.
Renamed/deleted rules disappear from the next output; fix any incoming links as
part of the rename/deletion. Stale pages and assets are not retained.

`bun run docs:sync` remains a compatibility alias for the complete build.
Running `bun run build` from `site/` uses the same pipeline.

Build output:

```txt
site/dist
```

## Local preview

```sh
bun run docs:dev
```

This builds once, serves on `http://127.0.0.1:4321`, and watches rule docs, public
guides, and public assets. Source/template changes restart through `bun --watch`.
Refresh the browser after rebuilding; no client-side hot-reload runtime is used.
Failed rebuilds report an error and keep serving the previous successful output.

To serve an existing build without watching:

```sh
bun run docs:preview
```

Pass `--port <number>` or `--host <address>` to the workspace dev/preview command
when needed. Unknown routes serve the custom error page with HTTP 404, not the
home page with HTTP 200.

## Deploy rules

- Source branch: `docs-main` (not `main`)
- After a stable tag release succeeds, the publish workflow advances `docs-main`
  to that exact released commit. Workers Builds builds and deploys it only when
  a watched path changed. Releases without site changes keep the existing deployment.
- Ordinary `main` pushes, prereleases, and `workflow_dispatch` package publishes
  do not update the production docs.
- Never force-push `docs-main`: an older release rerun must fail rather than
  roll the site back. A rerun for the same commit is harmless.
- Do not deploy from generated output branches
- Keep package publish and docs deploy logically separate

Recommended order for a release:

1. publish packages
2. verify npm install
3. create GitHub Release
4. build docs site
5. deploy docs site

## Consistency rules

- Rule content lives in `docs/rules/*.md`
- Build from `docs/rules/*.md` directly; no separate sync step is required
- Known standalone section labels are formatted as headings without changing their wording
- Markdown tables, links, fenced code, lists, and heading anchors use `Bun.markdown`
- Code examples are escaped plain code, without a syntax-highlighting dependency
- `docs/internal` and discussion logs are not part of the public docs site
- If README, rule docs, and site copy disagree, fix `README.md` and `docs/rules/*.md` first

## Current deploy settings

For Cloudflare Workers Builds (configured in Cloudflare, not `wrangler.toml`):

- Repository: `yoshi-taka/ci-perf-lint`
- Production branch: `docs-main`
- Preview builds: disabled
- Root directory: repository root
- Build command: `bun run docs:build`
- Deploy command: `bunx wrangler deploy`
- Build watch paths (include):
  - `site/**`
  - `docs/rules/**`
  - `docs/docker-cache-mount-persistence.md`
  - `docs/source-import-audit.md`
  - `wrangler.toml`
- Do not watch all files: product-only and internal-docs changes do not require
  a site build. Do not watch root `package.json` or `bun.lock`, so a version bump
  alone does not rebuild the site. If the root docs scripts or build environment
  change without a watched-file change, explicitly trigger a manual build.
- Build environment: `BUN_VERSION=1.4.4`, `SKIP_DEPENDENCY_INSTALL=1`
- `SKIP_DEPENDENCY_INSTALL=1` skips automatic project dependency installation;
  the site builder has no package dependencies. `bunx wrangler deploy` still
  obtains the deployment CLI separately.
- Output directory: `site/dist`, declared as static assets in `wrangler.toml`
- `site/public/_headers` is copied into the output. Workers applies
  `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: strict-origin-when-cross-origin` to static asset responses,
  preserving these headers from Pages. The local preview server does not
  interpret `_headers`; verify response headers on the deployed Worker.
- No Worker script, runtime variables, framework adapter, or Cloudflare
  credentials in GitHub Actions are needed. Actions only advances the Git branch
  using its checkout credentials (`contents: write`).

The `docs` job succeeding means the branch was advanced, not that Cloudflare
finished deployment. When watched files changed, check Workers Builds for the
resulting build and deployed commit. Otherwise, a skipped build is expected.
Verify the GitHub integration receives the workflow's push during setup;
if no build appears, investigate delivery before treating the release as deployed.

### One-time Pages migration

These are remote operations; obtain approval before branch pushes or cutover.

1. Choose a stable release commit containing the Workers configuration. Do not
   bootstrap from an old tag containing `pages_build_output_dir`.
2. Create `docs-main` at that commit with a non-force push:
   `git push origin <release-commit>:refs/heads/docs-main`.
3. Create the `ci-perf-lint-site` Worker, connect Workers Builds, and apply the settings
   above. Ensure repository rules allow the publish workflow to advance `docs-main`.
4. Verify the build on `workers.dev`: home, rule pages, CSS/JS, trailing-slash
   redirects, missing paths returning HTTP 404, robots.txt, and sitemaps. Compare
   production response headers and preserve any required zone-level settings.
5. Record the Pages custom-domain and DNS settings. Move
   `ci-perf-lint.veritycost.com` to the Worker only after verification, then verify
   the same URLs again. `SITE_URL` stays unchanged.
6. Disable the old Pages automatic deployments. Keep the Pages project for
   rollback; do not delete it during cutover.

For urgent docs fixes outside a release, explicitly approve a reviewed descendant
commit and advance `docs-main` to it without force. This is an exception: the
site will no longer describe exactly the last stable release.

Run `bun run docs:test` for site-only regression tests. It runs from the site
workspace with `site/bunfig.toml`, skipping the product test preload, so no `fast-check` or other
package installation is needed. Product tests keep using the root test setup.

## OG image prototype

Run `bun run --filter ci-perf-lint-site og:prototype` after building the site.
It writes three review images to `site/dist/og-prototype/`: `home.png`,
`missing-concurrency.png`, and `long-rule.png`. These are prototypes, not
production OG metadata; the next site build clears them.

The prototype uses bundled OFL-licensed Jost outlines, a small TrueType reader,
2x supersampled shape/text rasterization, and PNG encoding via `node:zlib`.
No package dependency, browser, system font, or network request is required.
The reader is deliberately limited to the bundled font: no hinting, kerning,
complex-script shaping, variable-font axes, or point-attached composites.
Unsupported characters fail explicitly instead of silently rendering blank.

The dedicated `Docs site` workflow also runs for rule Markdown-only changes,
which the product CI intentionally ignores. It builds without installing
dependencies and runs the site regression tests, including add/edit/rename/delete
and watch-mode updates.
