# prefer-oxlint-type-check-over-tsc

Workflow and package-script evidence requires an executed tsc invocation with its own explicit `--noEmit`. The last explicit true/false setting wins. Names, comments, displayed commands, project-option values and operands after `--` do not establish a no-emit check.

## Why it matters

Oxlint's type-aware mode runs a TypeScript type checker inside the same TypeScript program it uses for linting. That means one pass can both lint and report type errors, replacing a separate `tsc --noEmit` step and avoiding the duplicate program setup and analysis.

- `oxlint --type-aware` enables rules that need type information.
- `oxlint --type-check` additionally reports TypeScript compiler diagnostics, so the Oxc docs describe it as able to replace a separate `tsc --noEmit` step in CI.
- The backend is tsgolint v7 (stable, 2026-07; built on the TypeScript 7 native compiler, `typescript-go`) or the newer `tsrs` Rust port. Oxlint 1.92+ prefers `tsrs-lint` when `tsrs` is installed and falls back to tsgolint. Both cover 59 of 61 typescript-eslint type-aware rules, and tsgolint benchmarks 12-18x faster than ESLint plus typescript-eslint on large TypeScript codebases. TypeScript 7.0+ is required.

## What it flags

The rule reports a separate tsc type-check path when the repository already uses oxlint:

- GitHub Actions steps whose shell command explicitly runs `tsc --noEmit` (or `--noEmit true`).
- `package.json` scripts (for example `typecheck`, `type-check`, `check:types`) that run the same commands.

It only fires when oxlint is a repository dependency. `tsc -b` / `tsc --build` can emit JavaScript and declarations, so they are not flagged without explicit `--noEmit`. `--noEmit false` is also excluded. `vue-tsc` / `svelte-check` are intentionally out of scope because their coverage over `.vue` / `.svelte` files is not equivalent.

Package diagnostics cover the root and declared workspace manifests and require
that manifest's own `oxlint` dependency (not an alias to another package).
Root/sibling oxlint, TypeScript and backends are not borrowed. Child-only oxlint
or backend declarations can open the linting/tooling gates without root scripts.
Fixtures/generated output and workspace exclusions remain excluded.

Package prerequisites use the selected manifest's shared-lockfile importer or
selector and range-wide minimum-version evidence. A recognized v7 tsgolint or a
canonical tsrs declaration establishes backend presence. Explicit canonical tsrs
prerelease declarations also count as presence; this is not proof of their
runtime compatibility. Unknown versions produce verification/upgrade advice, not
an assertion that the package is ready. Different-package aliases do not establish
the required tool/backend. Hoisting, independent installs/overrides and arbitrary
config resolution still need review.

With tsrs as the only recognized backend, package readiness additionally requires
oxlint >=1.92 for automatic detection. A recognized tsgolint v7 fallback can still
use the existing >=1.51 prerequisite. Older or unresolved oxlint versions must be
verified/upgraded rather than described as ready.

Directory/source-changing scripts, package-manager cwd/workspace selectors,
explicit `tsc@...` commands and external/dynamic `--project` paths are skipped.
Local explicit project files are retained. A mixed no-emit/build script can be
reported, but any independent build/declaration invocation must be preserved.
Workflow diagnostics retain their existing repository-wide signals; workspace
workflow cwd resolution is not implemented here.

## Prerequisites

Folding type checking into oxlint requires:

- A current oxlint. The `typeAware` / `typeCheck` config options were added in oxlint 1.51.0; use the latest release.
- `oxlint-tsgolint@7` or `tsrs` installed as a dev dependency (the type-aware engine; oxlint 1.92+ prefers `tsrs-lint` when `tsrs` is present).
- TypeScript 7.0+. Type-aware linting is powered by `typescript-go` (tsgolint) or the `tsrs` Rust port, both built on TypeScript 7. Some legacy `tsconfig` options are unsupported (for example `baseUrl`), and options deprecated in TypeScript 6.0 / removed in 7.0 must be migrated first (see `ts5to6`).

The finding message states which prerequisite is still missing for the repository.

## Suggested action

Confirm oxlint and the type-aware backend (`oxlint-tsgolint` or `tsrs`) are current, then replace the separate tsc type-check with `oxlint --type-aware --type-check` on the lint step and remove the redundant tsc invocation. Keep any separate declaration/build emit.

## Verification

Compare CI type-check wall-clock time and reported type errors before and after folding `tsc --noEmit` into `oxlint --type-aware --type-check`.

## Sources

- https://oxc.rs/docs/guide/usage/linter/type-aware
- https://oxc.rs/blog/2026-07-22-type-aware-linting-stable
