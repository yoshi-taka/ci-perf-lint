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
- a Cargo workspace with more than one visible member, or an uncounted workspace

The workflow rule reads root and explicitly CI-referenced standalone child
projects, not arbitrary nested crates. Root/sibling file configuration cannot
exempt an independent child workspace. Later eligible steps are checked even if
an earlier test path is small or already adopted; at most one finding per job.
Literal same-repository checkout paths are mapped into the analyzed tree.

Unknown cwd/manifest selectors, shell directory changes, external config/directory
links, custom shells, foreign/multiple checkouts, missing explicit manifests,
and unresolved member-to-workspace relationships remain unclassified.
Explicit target or runner selection (`--target`, `CARGO_BUILD_TARGET`,
`CARGO_TARGET_*_RUNNER`) also abstains: this rule does not establish runner
compatibility. Arbitrary scripts/actions, user/global Cargo config and checkout
ref contents are not evaluated. The analyzed tree and normal clean-CI defaults
are assumed.
Visible target/runner writes to `GITHUB_ENV` also leave later steps in that job
unclassified, without affecting earlier steps or other jobs.

Manifest and adoption signals retain their existing text heuristic, not full
TOML/Cargo metadata interpretation. Workspace member counts are still literal
array-entry counts, not glob expansion. Unresolved member ownership is not
treated as a new independent project. Repository-level advice remains root-only
and separate from this workflow expansion; cargo-shear collection is unchanged.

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
