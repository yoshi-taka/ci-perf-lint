# namespace-cache-before-toolchain

Flags a Namespace toolchain cache mode that appears before the matching package manager or toolchain is set up. Reported as a warning in default strict mode.

## Why it matters

Namespace documents that for package-manager or toolchain cache modes the
executable must be available before `nscloud-cache-action` runs, otherwise the
step fails. The recommended order is checkout → toolchain setup → Namespace
cache action → install → build/test. Caching arbitrary files with `path:` does
not have this requirement.

References:

- [Namespace: nscloud-cache-action cache modes](https://namespace.so/docs/reference/github-actions/nscloud-cache-action.md)

## What it flags

A job on a static Namespace runner where a cache mode requiring an executable
appears before a step that sets up that exact toolchain, with no earlier step
setting it up. The matched pairs are:

| Cache mode | Toolchain setup |
|---|---|
| `npm` | `actions/setup-node` |
| `pnpm` | `pnpm/action-setup`, `corepack enable` |
| `yarn` | `corepack enable`, `actions/setup-node` |
| `bun` | `oven-sh/setup-bun` |
| `go` | `actions/setup-go` |
| `python`, `poetry`, `uv` | `actions/setup-python`, `pipx install poetry`, `astral-sh/setup-uv` |
| `gradle`, `maven` | `actions/setup-java`, `gradle/actions/setup-gradle` |
| `ruby` | `ruby/setup-ruby` |
| `composer` | `shivammathur/setup-php` |
| `deno` | `denoland/setup-deno` |
| `golangci-lint` | `golangci/golangci-lint-action` |

Findings consolidate to one per job and name only the toolchains that are
actually set up later in the same job.

Not flagged:

- An unrelated setup step after the cache action. A `rust` cache followed by
  `actions/setup-node`, or a `pnpm` cache followed by `actions/setup-java`, is
  not a match.
- A toolchain already set up before the cache step, a toolchain installed
  through a local composite action that this scanner cannot resolve, or no
  matching setup step at all (the toolchain may come from the runner image).
- `nix` and `mise`, for which the docs explicitly require the cache action to
  come **before** installing the tool. `rust` is also excluded: real repositories
  deliberately mount the Rust cache before `rustup toolchain install` so writes
  land on the volume, and the docs do not explicitly state a failure for that
  mode. Also excluded: presets available by default on hosted runners (`apt`,
  `brew`, `xcode`, `python` pip cache, `kotlin-native`, `playwright`,
  `cocoapods`, `swiftpm`), and caches using only explicit `path:` inputs.
- Expression-based runner labels, reusable-workflow jobs, and non-Namespace runners.

## Suggested action

Move the matching toolchain setup step before the Namespace cache action. Keep
cache modes, paths, versions and all other steps unchanged. Do not reorder
Nix or Mise caches, which are intentionally cache-first.

## Verification

Run on a fresh cache volume and confirm the cache step no longer fails for a
missing executable. Then compare toolchain setup, install and build times on a
warm run, and confirm publication and required checks are unchanged.
