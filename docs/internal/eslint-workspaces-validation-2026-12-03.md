# ESLint concurrency workspace validation — 2026-12-03

## Outcome / limits

`prefer-eslint-concurrency` package diagnostics now use each declared workspace's
own dependency declaration and shared-root-lockfile importer/selector evidence.
Do not merge root/sibling versions. Tooling/linting gates recognize child-only
ESLint declarations even without root manifests or scripts.

Unknown/spanning ranges remain unknown. Upgrade advice requires every allowed
version to be in `[9.0, 9.34)`; flag advice requires every allowed version to
support concurrency and an eligible local ESLint command without an explicit
concurrency setting. ESLint 8 migrations are not inferred.
Package diagnostics are `warning`, following the repository severity policy.
Workflow diagnostics retain root-only version evidence and existing `suggestion`
severity; workflow working-directory resolution is outside this change.

Root lockfiles are parsed once per scan. npm checks the workspace declaration and
nearest dependency entry; pnpm selects the exact importer; Yarn matches the
manifest selector. Child Bun versions require an unambiguous matching package
version; ambiguous graphs remain unresolved. Legacy root-only formats cannot lend
child versions. A child without its own ESLint declaration does not inherit the
root version for this rule. Independent nested installs, binary Bun locks,
arbitrary overrides/resolutions, worker/plugin compatibility and speedups are not
established here. These exclusions can leave real eligible work unreported.

Scripts changing/source-loading shell context, selecting another workspace/cwd,
or explicitly selecting `eslint@...` are conservatively skipped. Setting values,
configuration files and upstream scripts are not executed.

## Reproduction / isolation

- Tool baseline: `8f7010a987d1626fbed75bf851f90192abc49ee4`.
- Candidate worktree:
  `/Users/as/.local/share/opencode/worktree/89effe/eslint-workspaces`.
- Original checkout had unrelated uncommitted edits; none were copied, reverted
  or modified by this work.
- Artifacts:
  `/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/eslint-workspaces.ohf43C/`.
  `implementation.tar.gz` snapshots candidate source/tests/docs/formal inputs;
  `validate.ts` compares baseline/candidate through `analyzeRepository`;
  `results.json` retains manifest paths, source lines, scripts, version evidence
  and handoffs.
- Baseline `src/` extracted with `git archive`; tool dependencies linked from
  the existing checkout. Full shallow corpus clones, no dependency installation
  or execution of upstream scripts.
- Analyzer options: `targetPath: "."`, `topCount: 10000`, `mode: "strict"`.
  Counts below include only this rule's `package.json` diagnostics.
- Commands: `bun <artifacts>/validate.ts`;
  `bun run --cwd formal verify:eslint-workspaces`.

The archive is the local uncommitted snapshot reference. The committed source,
tests and optional formal checker are the durable reproduction inputs after
temporary artifacts are removed.

## Real repositories

| Repository | Revision | Manifests incl. root | Before | After |
|---|---|---:|---:|---:|
| https://github.com/t3-oss/create-t3-turbo | `8f945b7bb3bfb3ca8358d48b1ff0214079bc11ee` | 14 | 0 | 9 |
| https://github.com/shadcn-ui/ui | `c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7` | 7 | 1 | 2 |

- **TP: t3, 9 child flag-review findings.**
  `apps/expo/package.json:13`, `apps/nextjs/package.json:10`,
  `apps/tanstack-start/package.json:11`, plus api/auth/db/ui/validators and
  tooling/tailwind. Local `catalog:` declarations resolve to ESLint 9.38.0 in
  their pnpm importers. Scripts run
  `eslint --flag unstable_native_nodejs_ts_config` without concurrency.
  Handoffs preserve the existing flag and require checking worker/plugin behavior.
- **TP: shadcn, existing root + 1 new child upgrade finding.**
  `apps/v4/package.json:119` declares `eslint: "^9"`; its importer resolves
  9.26.0. The advice upgrades first rather than adding an unsupported flag.
  Root `package.json:65` retains its existing 9.26.0 upgrade advice.
- **TN controls:** t3 root delegates to `turbo run lint`, with no own ESLint
  dependency; it receives no package ESLint finding. `tooling/eslint` declares
  ESLint 9.38.0 but has no direct lint script and receives none.
  Shadcn helpers/react/registry/shadcn/tests have no own ESLint declaration and
  receive none.
- **FP/FN inventory:** independently select each real pnpm importer from YAML,
  read its ESLint version, and inventory direct `eslint` script calls across all
  21 selected manifests. The expected path sets exactly match all 11 candidate
  findings. Source lines, versions and severity were checked for every finding.
  Within this inventoried scope, no FP or remaining FN observed; the 10 added
  child findings were absent before.
- **Unresolved coverage:** runtime speed/worker compatibility; inherited root-only
  tooling, indirect wrappers and unmodeled shell; effective config/override
  resolution. Real positive examples for npm, Yarn and Bun workspace lock
  selection were not audited in this run; those paths have synthetic integration
  and existing official-format/fuzz regression coverage only.

Real command/range/catalog shapes are retained in
`test/analyze-repository-eslint-workspaces.test.ts`.

## Formal / implementation comparison

Existing optional `z3-solver` 5.4.1. Temporary experiment first, retained as
`formal/eslint-workspaces.ts`; no new dependency or permanent CI integration.

Finite model: root/target/sibling declaration bits, target and root exact-version
categories, local command presence and explicit concurrency. The modeled gates
use dependency evidence only; actual gates also admit broader evidence. No
desired gate result or version equality is assumed.

- Child-only positive: SAT.
- Eligible child blocked by dependency-driven gates: UNSAT.
- Deliberately root-only gate: missed-child counterexample SAT.
- Deliberately borrowed root version: disagreement counterexample SAT.

This is a bounded model check, not a proof of parser/implementation correctness.
Compare the actual analyzer over all 128 combinations:
root/child/sibling in `{unknown, 8.57.1, 9.20.0, 9.34.0}`, with exact manifest
versions or `catalog:` + pnpm importers. Path sets, old/new advice and severity
agree throughout. Ordinary tests additionally cover range order/boundaries,
legacy/spanning versions, child-only declarations without scripts, npm nearest
entries, pnpm catalog/peer suffixes, Yarn selectors, Bun ambiguity, command
scope/version overrides, explicit concurrency, fixtures and exclusions.

## Verification

- `bun run lint`: pass.
- `bun run audit:static`: pass (only the existing production-benchmark exclusion
  warning from Fallow).
- `bun run test`: 10,034 pass, 1 skip, 0 fail; 424 files.
- Optional Z3 check + 128 actual analyzer comparisons: pass.
- Final real-repository before/after run + independent importer inventory: pass.
- `git diff --check`: pass.

No upstream package scripts or CI workloads executed. No measured speedup.
Initial validation preceded commit/main integration.

Main integration check on top of `a1c0adf`: lint/static audit pass;
10,099 tests pass, 1 skip, 0 fail across 427 files. The optional Z3 check
and 128 analyzer comparisons also pass in the integrated checkout.

Initial broad checks caught an obsolete `suggestion` expectation and a root-only
adapter no longer used by production. Update the expectation to `warning` and
move the root-format adapter into test support, without changing existing format
assertions. Existing full tests and unused-code audit provide the prevention
guard; no suppression or new automation added.
