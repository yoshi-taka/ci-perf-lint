# prefer-typescript-5-performance-milestone

The selected package's compatible shared-lockfile version takes precedence over
declared lower bounds. Without it, a milestone is recommended only if all allowed
versions are TypeScript 5.x and below that milestone. Ranges crossing milestones
can only justify a later milestone above their whole range; otherwise stay silent.

## What it flags

Flags a repository that depends on TypeScript 5.x but is still below the next notable 5.x performance milestone.

Current milestone sequence:

- below `5.2` -> recommend `5.2`
- `5.2` to `5.4` -> recommend `5.5`
- `5.5` to `5.8` -> recommend `5.9`

This rule reads the root and declared workspace manifests (npm/Yarn/Bun workspaces
or pnpm workspace declarations). Dependencies and `types`/`typings` exclusions are
local to each manifest: a publishing root/sibling does not suppress an app, and a
child does not inherit a root TypeScript version for this rule.
Both `types` and `typings` string fields suppress the TypeScript finding.
This is the existing manifest-field heuristic, not a complete declaration/export audit.

Shared lock evidence uses the common workspace-aware dependency resolver: npm's
nearest entry, pnpm's exact importer, Yarn's selector, or unambiguous Bun evidence.
Unknown protocols, different-package aliases and unresolved catalogs remain
unknown. Independent nested installs and package-manager overrides are not fully
resolved. Root-wide workspace scans keep fixture/generated noise exclusions;
explicit prefixes honor matching package directories regardless of those names.
Workspace exclusions and repository-external symlink targets remain excluded.

## Why it matters

TypeScript 5.x has a few especially relevant performance milestones.

- `5.2`: improved some heavy type relation checks, with the TypeScript team showing over 33% speed-up on a drizzle case
- `5.5`: improved language service and public API performance, with the TypeScript team citing 5-8% faster API-based builds and 10-20% faster language service operations
- `5.9`:
  - Caching intermediate type instantiations (PR #61505): reduces redundant work and allocations during type parameter substitution. Beneficial for type-heavy libraries like Zod and tRPC.
  - Optimizing file existence checks (PR #61822): removes unnecessary closure allocations. ~11% speed-up in larger projects.

`5.7` is also relevant as a secondary milestone on Node 22 because TypeScript can benefit from compile caching at process startup.

## Current heuristic

The rule requires:

- a detectable `typescript` dependency in `package.json`
- JavaScript tooling evidence (including a TypeScript/Vitest declaration in a
  selected workspace); a heavy workflow is no longer required

The ordinary upgrade diagnostic is a `warning`, including for repository-only package evidence.
It does not establish that the compiler runs in CI or that an upgrade is safe.
Other TypeScript rules and workflow version evidence are unchanged.

### Dependency peer constraints

For npm lockfile v2/v3 and pnpm lockfile v9, the rule checks TypeScript peer
ranges on the selected package's direct, lock-resolved dependencies. If a
supported range admits the current exact TypeScript version but excludes the
**entire** recommended minor line, the warning recommends a coordinated
dependency update instead of upgrading TypeScript alone. The diagnostic names
the dependency, resolved version and peer range.

This establishes a compatibility constraint, not that the package is a
compatibility test. Root/sibling declarations, the package's own peer-only
declarations, unresolved dependencies, unsupported ranges and missing metadata
cannot establish that constraint. Unions are supported only when every branch
is understood; admitting even one target patch prevents the blocking conclusion.
Yarn/Bun peer metadata, transitive consumers and nested lockfiles are not
analyzed. Ordinary conditional advice remains when evidence is unavailable.

### Explicit compatibility matrices

A narrow GitHub Actions pattern identifies an older TypeScript version as a
compatibility-test target rather than an ordinary upgrade opportunity:

```yaml
jobs:
  compatibility:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: packages/app
    strategy:
      matrix:
        typescript: ['5.8.3', '5.9.3']
    steps:
      - uses: actions/checkout@v4
      - run: npm install --no-save --ignore-scripts typescript@${{ matrix.typescript }}
      - run: npm run typecheck
```

Here, `packages/app/package.json` must declare its own TypeScript version
matching one tested version, and its `typecheck` script must visibly invoke
`tsc` for compilation, for example `tsc --noEmit`, without lifecycle hooks.
This describes audited command text; the linter never executes the compiler.

The same job must install and check at least two distinct exact versions in the
**same** manifest's directory. A sibling's tests, an unused version axis, a
printed command or a directory called `compat` is not enough. The installation
must consume the matrix value, precede the compiler script, and use npm
`--no-save --ignore-scripts`. Unknown intervening commands/actions invalidate
the tracked installation. Step, job and workflow working-directory defaults are
honored.

Supported matrices are literal scalar axes or include-only literal rows, capped
at 64 rows, on known hosted Ubuntu/macOS runners using default POSIX, bash or sh
shells. Conditional jobs/steps, mixed include/axes, exclusions, dynamic matrices,
containers, reusable workflows, custom checkout paths/refs/repositories, local
`.npmrc` files and environment overrides other than `CI` remain unknown.
Other package managers and indirect/chained scripts are not traced.

Recognized targets do not produce an upgrade warning or affect the CLI's finding
exit status. They are retained separately in JSON `compatibilityFindings`, with
the workflow, job and tested versions. `--findings-only` includes those details
after actionable findings, even in strict mode; normal output shows their count
without adding them to the fix list. Explicit reasoned suppressions also apply
to these retained details.

This is evidence of compatibility-test intent, not proof that CI ran or passed.
No broader compatibility intent is inferred when the command flow is unknown.

## When to ignore it

Ignore this finding when:

- the repo is pinned to an older TypeScript for compatibility reasons
- upgrade validation cost is currently higher than the expected runtime gain
- the visible workflow job is not meaningfully affected by TypeScript compiler or API performance

For an intentional compatibility pin, add a reasoned exact-path suppression to
the root `package.json`; see [reasoned suppressions](../../README.md#reasoned-suppressions).

## Suggested verification

- Compare type-check time before and after the upgrade
- If relevant, compare API-based tool timings such as loaders, test transforms, or editor-facing build integrations

## Sources

- https://devblogs.microsoft.com/typescript/announcing-typescript-5-2/
- https://devblogs.microsoft.com/typescript/announcing-typescript-5-5/
- https://devblogs.microsoft.com/typescript/announcing-typescript-5-7-beta/
- https://devblogs.microsoft.com/typescript/announcing-typescript-5-9/
