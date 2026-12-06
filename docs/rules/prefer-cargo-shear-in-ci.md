# prefer-cargo-shear-in-ci

Suggests running an unused-dependency check (`cargo-shear` or `cargo-machete`) in CI for Rust workspaces.

## What it detects

- Dependencies declared in the root Cargo project or a project explicitly
  referenced by supported GitHub Actions Cargo build/check/test commands.
- No visible executed check covering those dependency declarations.
- No applicable workspace/package tool metadata or local configuration signal.

A crate that declares no dependencies is skipped, since there is nothing to check.
One finding per workspace, at its root manifest, lists the uncovered declarations.
Local declarations do not prove unused dependencies or CI waste.

## Project and check scope

- Literal cwd and `--manifest-path` select a project. Declared members, bounded
  `*`/`**` globs, literal exclusions, `package.workspace` pointers and transitive
  in-workspace path dependencies determine the owner. Paths inherited through
  `workspace.dependencies` are relative to the workspace root. Unused workspace
  path definitions do not create phantom members. External/outside links,
  unsupported metadata/patterns, missing members and exceeded bounds abstain.
- No arbitrary recursive project discovery. Root is inspected without CI;
  child workspaces need direct supported Cargo command evidence.
- Executed `cargo shear`/`cargo-shear` covers its resolved workspace, including
  when invoked from a member or through `uv run`/`uvx` wrappers. Supported
  workspace-wide `cargo udeps` is also recognized; ambiguous package/option
  scope is unclassified.
- `cargo machete`/`cargo-machete` recursively covers its literal cwd or supplied
  literal paths, not merely its Cargo workspace. A root recursive scan can
  legitimately cover multiple independent child workspaces. A member-local
  scan does not exempt siblings outside that directory tree. The default
  `bnjbvr/cargo-machete` action is recognized as a checkout-wide scan.
- Printed examples, comments and installation alone do not establish execution.
  Complex/dynamic audit coverage remains unclassified, not adopted. If an audit's
  coverage cannot be bounded at all, advice is withheld rather than claiming
  the other projects have no check.
- Canonical `[workspace.metadata.cargo-shear]` / `cargo-machete` signals apply to
  that workspace. `[package.metadata.cargo-shear]` / `cargo-machete` applies only
  to that package, not siblings. Legacy shear/machete metadata and local
  `.cargo-shear.toml`, `.shear.toml`, `shear.toml`, `.machete.toml` presence remain
  compatibility signals, not proof that the tool reads those files or runs in CI.
  Workspace dependency definitions still require workspace-wide coverage.

This is a static recommendation, not full TOML/Cargo/shell execution or dependency
resolution. Arbitrary scripts/actions, other CI providers' cwd, checkout-ref
content and user/global configuration are not evaluated. Checked content and
normal clean-CI defaults are assumed; conditional checks count as visible
adoption, not proof they run for every event.

## Why it matters

Unused dependencies can add build work, cache space and build-graph synchronization.
Removing confirmed-unused dependencies may reduce build time and target size;
the effect depends on the actual build graph.

`cargo-shear` is the current best tool: it uses rust-analyzer's parser to analyze sources statically (no compile needed), runs once on a single platform for all targets, and also detects misplaced dependencies and unlinked source files. It supports `--fix`, JSON output, and CI exit codes. `cargo-machete` is a faster but less precise alternative.

## Suggested action

Add a CI step that runs `cargo-shear` on the workspace and fails on findings, for example:

```sh
cargo install cargo-shear && cargo shear --deny-warnings
```

Add ignore configuration for the few false positives: macro-generated imports (use `--expand` on nightly), dependencies used only through features or conditional compilation, and cargo-hakari `workspace-hack` crates.

## Measurement

Compare `cargo build` / `cargo check --workspace` wall-clock time, dependency count, and target directory size before and after removing unused dependencies.
