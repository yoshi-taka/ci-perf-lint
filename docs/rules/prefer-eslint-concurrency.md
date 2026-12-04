# prefer-eslint-concurrency

Workflow and package-script evidence share command-position extraction. Tuning/help flags must belong to the actual ESLint invocation, not an ignore pattern, rule value, printed example or another command. Supported wrappers and executed substitutions remain detectable.

## Why it matters

ESLint v9.34.0 added multithread linting through the `--concurrency` CLI flag. Files are processed on several worker threads instead of a single main thread, and ESLint reports roughly 1.30x to 3.01x faster linting on large projects. The flag is **opt-in**: the default is `off`, equivalent to `--concurrency=1`, so existing configurations stay single-threaded until they ask for more.

`--concurrency` accepts a positive integer (for example `4`), `auto`, or `off`. For sufficiently large projects, `auto` picks about half of the reported CPU cores. The gains are largest when linting many files on a multi-core machine with fast I/O; if configuration or plugins are slow to initialize, too many threads can slow things down, and virtualized CI runners may see smaller gains.

Upgrading alone is not enough. ESLint v9 as a whole is roughly on par with v8 for general runs, so the actionable performance change is the combination of ESLint 9.34 or later **and** passing `--concurrency`.

## What it flags

- Repository configuration that pins `eslint` in the 9.x line below the release that added multithread linting (9.0 to 9.33), reported as a `warning` on `package.json`. ESLint 8 and earlier are ignored because they use the legacy eslintrc config format, so upgrading is a migration rather than a dependency bump.
- `package.json` scripts that invoke ESLint without `--concurrency` on ESLint 9.34 or later, reported as a `warning`.
- CI steps that invoke ESLint directly (for example `npx eslint .` or `eslint --max-warnings=0`) without `--concurrency` on ESLint 9.34 or later, reported as a `suggestion`.

Direct invocations are detected across GitHub Actions, Buildkite, CircleCI, and GitLab CI. Steps that only call an indirect script such as `npm run lint` are not flagged by the workflow rule; the script itself is covered by the repository diagnostic.

Package diagnostics cover the root and declared npm/Yarn/Bun/pnpm workspaces,
excluding fixtures, generated output and excluded packages. Each manifest must
declare its own ESLint dependency: root-hoisted tooling is not inferred for a
child without a declaration. Version information is never merged across siblings.
Peer-only declarations describe consumer compatibility and are not treated as
the package's installed ESLint version.

The shared root lockfile is parsed once per scan. npm uses the selected workspace
declaration and nearest matching `node_modules` entry; pnpm uses its exact importer;
Yarn uses its declared selector. Child Bun importers require an unambiguous package
version across the text lockfile; multiple candidates remain unknown. Legacy npm
v1 and pnpm files without importers cannot supply child versions. Independent
nested lockfiles and effective package-manager override/resolution behavior are
not resolved.

Compatible lock evidence is preferred over the manifest range. Without it, every
allowed version must establish the condition: an unresolved `^9.26.0` spans the
9.34 milestone and proves neither an upgrade need nor support for the flag.
ESLint 8-to-9 spanning ranges, unsupported protocols, aliases to different packages
and unknown versions are skipped. Compatible exact pnpm importer versions can
resolve `catalog:` declarations.

Scripts that change/source shell scope, select another directory/workspace, or
explicitly select `eslint@...` are skipped rather than borrowing the manifest's
version. Explicit `--concurrency` settings, including `off`, remain unchanged.
Workflow diagnostics retain the existing root-only version evidence and
`suggestion` severity; workspace-aware workflow cwd resolution is not implemented.

Packages whose scripts explicitly select `ESLINT_USE_FLAT_CONFIG=false` are
skipped, including upgrade advice: `--concurrency` is not registered in legacy
eslintrc mode. Direct workflow commands with that assignment, or effective
workflow/job/step environment values selecting it, are also skipped.

## Suggested action

- Move the selected package's `eslint` dependency to the latest 9.x release (at least 9.34). Preserve its configuration format, plugins and explicitly selected legacy-config mode; do not infer that every ESLint 9 package already uses flat config.
- Add `--concurrency=auto` to ESLint invocations in CI steps and package scripts, or choose a fixed thread count that matches the runner.

## Verification

Compare ESLint wall-clock time before and after adding `--concurrency`, and re-measure on the actual CI runner. Try `auto` against a fixed thread count such as `2`, `3`, or `4`, and keep `--concurrency=off` as a baseline, because initialization-heavy configs and limited or virtualized cores can reduce the gain.

## Sources

- https://eslint.org/blog/2025/08/multithread-linting/
- https://eslint.org/blog/2025/08/eslint-v9.34.0-released/
- https://eslint.org/docs/latest/use/command-line-interface
