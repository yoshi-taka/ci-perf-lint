# prefer-nextest-for-heavy-rust-tests

Cargo test/nextest evidence comes from executable command positions, not step labels, comments or output. Workspace/package/doctest flags belong to their own invocation; `--doc` or `--no-run` on one command does not suppress a separate real test command.

## What it flags

Flags heavy-looking Rust test jobs that still run `cargo test` without visible `cargo-nextest` adoption.

## Why it matters

`cargo-nextest` is designed as a faster CI-oriented Rust test runner. It can improve wall-clock time for larger workspaces, multi-binary test suites, and integration-heavy jobs by using a different execution model from plain `cargo test`.

The rule does not suggest blindly replacing every Rust test command. Small crates and simple unit-test jobs may not benefit enough to justify a migration.

## Current heuristic

The rule requires all of the following:

- the executing project has a visible owned `Cargo.toml`, resolved from literal
  step > job > workflow cwd or an explicit `--manifest-path`
- that project does not already show `nextest.toml`, `.config/nextest.toml`, or
  `nextest` in its Cargo manifest
- the same job does not already run `cargo nextest`, `nextest run`, or install
  `cargo-nextest` (the existing job-wide adoption heuristic)
- a job visibly runs `cargo test`
- the `cargo test` step is not only `cargo test --doc`
- the job or repository has a heavy Rust test signal

Heavy Rust test signals include:

- `cargo test --workspace`
- `cargo test --all`
- `cargo test --all-features`
- `cargo test --tests`
- `cargo test --benches`
- a matrix job
- service containers
- job names such as `integration`, `e2e`, `slow`, or `full`
- a resolved Cargo workspace with more than one member

A single target (`--lib`, `--bin`, `--test`) combined with a test-name filter is
treated as focused: matrix and workspace-size signals alone do not make it heavy.
Workspace-wide flags still do. This avoids recommending nextest for serialized
loom-style runs that execute one narrowed test group at a time.

The workflow rule reads root and explicitly CI-referenced Cargo projects, not
arbitrary nested crates. Declared members and in-workspace local path
dependencies resolve to their actual workspace root. Literal `package.workspace`
pointers are checked against membership; excluded packages and nested independent
workspaces do not inherit unrelated ancestor adoption. Root/sibling file
configuration cannot exempt an independent child workspace. A member-local
nextest file does not configure the workspace. Later eligible steps are checked even if
an earlier test path is small or already adopted; at most one finding per job.
Literal same-repository checkout paths are mapped into the analyzed tree.

Unknown cwd/manifest selectors, shell directory changes, external config/directory
links, custom shells, foreign/multiple checkouts, missing explicit manifests,
and unresolved member-to-workspace relationships remain unclassified. Membership
supports bounded `*`/`**` globs, literal exclusions, root packages, inherited
workspace dependency paths and transitive local paths within the workspace.
Unsupported patterns, missing declared manifests, external links and exceeded
limits do not produce a partial owner guess.
Explicit target or runner selection (`--target`, `CARGO_BUILD_TARGET`,
`CARGO_TARGET_*_RUNNER`) also abstains: this rule does not establish runner
compatibility. Arbitrary scripts/actions, user/global Cargo config and checkout
ref contents are not evaluated. The analyzed tree and normal clean-CI defaults
are assumed.
Visible target/runner writes to `GITHUB_ENV` also leave later steps in that job
unclassified, without affecting earlier steps or other jobs.

Membership uses a bounded static TOML subset, not full Cargo metadata resolution.
Adoption retains the existing config-presence/manifest-text heuristic. Workspace
counts include the root package and discovered members, not just array entries.
Default package/feature selection and actual test cost are not resolved.
Unresolved ownership is not treated as a new independent project.
Repository-level nextest advice remains root-only, requires a resolved root
workspace, and uses the same member count. Visible `cargo nextest run` or
nextest installation in a workflow suppresses that repository advice.
Unused-dependency check coverage is handled separately by
[prefer-cargo-shear-in-ci](prefer-cargo-shear-in-ci.md).

## When to ignore it

Ignore this finding when:

- the Rust test suite is already fast enough
- `cargo test` behavior is intentionally required
- doctests are the only test target
- `cargo-nextest` does not support the repository's required test behavior
- migration risk is higher than the expected CI time savings

## Suggested verification

- Compare `cargo test` and `cargo nextest run` wall-clock time on the same runner
- Use equivalent workspace, package, feature, and target flags
- Keep a separate `cargo test --doc` step if doctests matter
- Check that failure output and flaky-test behavior remain acceptable

## Sources

- https://nexte.st/
- https://nexte.st/docs/benchmarks/
- https://nexte.st/docs/design/how-it-works/
