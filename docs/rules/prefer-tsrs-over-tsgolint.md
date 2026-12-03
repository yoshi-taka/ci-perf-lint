# `prefer-tsrs-over-tsgolint`

Reported as a warning in default strict mode.

## Why it matters

`tsrs` is the Rust port of the TypeScript 7 compiler, usable as an oxlint
type-aware backend. It implements all 61 rules of tsgolint v7.0.2007 as a
drop-in replacement, and is measured up to 5x faster with around 70% less
memory than tsgolint — up to 7x when linting and type-checking share a single
pass inside oxlint. Oxlint 1.92+ prefers tsrs automatically whenever it is
installed, falling back to tsgolint.

Performance figures: oxc blog, "Faster type-aware linting with tsrs"
(2026-11-17), with teams at Cloudflare, Owner.com and OpenAI using it for
type-aware linting.

## What it flags

A `package.json` that:

- depends on `oxlint-tsgolint` (the older type-aware backend)
- does not depend on `tsrs`, and no script already invokes it
- is on the new stack: `oxlint-tsgolint` v7.x or `typescript` 7.x

Root and declared npm/Yarn/Bun/pnpm workspace manifests are audited separately.
The backend must be declared by that manifest and have recognizable version
evidence. The package's compatible shared-lockfile importer/selector takes
precedence over its range. Without a resolved version, the entire backend or
TypeScript range must establish v7; unrelated aliases, unknown protocols,
unresolved catalogs and cross-major ranges do not establish that.

Only this package's `tsrs` declaration or actual local `tsrs`/`tsrs-lint` script
invocation suppresses its finding. Printed examples/comments do not. Scripts
changing directory, sourcing shell state or selecting another workspace do not
establish local adoption. Root/sibling adoption is not silently inherited.
Configs and indirect script delegation are not resolved by this heuristic.

A child's backend declaration can open the linting/tooling gates without a root
manifest or CI script. Shared resolver limitations remain (independent nested
installs/overrides, ambiguous Bun graphs); fixtures/generated/excluded packages
are not scanned. Unknown versions remain unknown.

Not flagged:

- `tsrs` present (oxlint already prefers it; keeping tsgolint as fallback is
  valid)
- older 0.x `oxlint-tsgolint` with TypeScript 6 — that stack needs the
  TypeScript 7 migration first, which is separate advice
- ESLint-based repositories

## Suggested action

```sh
pnpm i -D tsrs
pnpm i -D oxlint@latest   # 1.92+ prefers tsrs automatically
pnpm exec oxlint --type-aware --type-check
```

For a compatible installation oxlint normally detects the installed backend.
Verify the actual package-manager resolution, effective binary, TS7/config and
worker compatibility first: a root backend may already serve a child through
hoisting even without a local declaration. Do not infer that from names alone,
install a duplicate blindly, or remove a checker based only on this finding.
Keep `oxlint-tsgolint` as a fallback while tsrs stabilizes, and report any
diagnostics, fix, or suggestion differences to the tsrs repository.

## Verification

- Compare type-aware lint and type-check wall time and peak memory before
  and after the switch.
- Confirm the same diagnostics appear (61 shared rules) and investigate any
  differences before removing tsgolint.
