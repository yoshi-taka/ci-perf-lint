# Oxlint workspace collectors — 2026-12-03

## Outcome and scope

Rules: `prefer-tsrs-over-tsgolint`, `prefer-oxlint-type-check-over-tsc`.
Both remain `warning`.

Root + declared workspace manifests are audited independently. Local backend
declarations open the tooling/linting gates; root/sibling versions, tsrs adoption
and prerequisite readiness are not inherited.

- tsrs advice requires a recognizable own tsgolint dependency and known v7
  tsgolint or TypeScript evidence. Whole ranges must establish v7; compatible
  selected-importer lock versions take precedence. Unresolved catalogs,
  unsupported aliases/protocols and cross-major ranges are not guessed.
- Suppress tsrs advice for a local tsrs declaration or actual local tsrs/tsrs-lint
  script invocation, not printed examples/comments or a different cwd/workspace.
- Separate-check advice requires a local oxlint declaration and explicit
  no-emit invocation. Scope-changing commands, pinned tsc@ invocations and
  external/dynamic project paths are skipped. Build/declaration output remains
  outside replacement advice; a mixed script must preserve its separate emit.
- Package prerequisite text uses only local version/presence evidence. Old
  tsgolint 0.x does not establish a v7 backend. Canonical explicit tsrs prerelease
  declarations count as presence, not runtime compatibility. Unknown versions
  request verification rather than claim readiness.
  A tsrs-only backend requires oxlint >=1.92 auto-detection; a recognized v7
  tsgolint fallback retains the >=1.51 prerequisite.
- Workflow diagnostics retain their existing repository-wide evidence; their
  working-directory/installed backend resolution was not changed.

These are conditional migration-review findings. Actual binary/backend resolution,
hoisting, config options, project references, worker compatibility and identical
diagnostics must be verified before removing any checker or fallback.
Common workspace resolver limitations/exclusions remain; no claim of complete
installed dependency-graph resolution or an upstream CI speedup.

## Reproduction

- Baseline tool: `bc92982b66b6043972d9e027a60e6b70186033ce`.
- Candidate: this change's source/tests/docs/optional formal checker.
- Local artifacts:
  `/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/oxlint-workspaces.Ppc3zL/`.
  `implementation.tar.gz` is the uncommitted candidate snapshot plus validation,
  perf and temporary-model scripts.
- Baseline source extracted via `git archive`; existing tool dependencies linked
  without installation. Full shallow real-repository clones; no upstream script,
  dependency install or compiler execution.
- `validate.ts`: baseline/candidate through `analyzeRepository`, strict mode,
  target `"."`, topCount 10000, filtering these rule IDs to repository scope.
  `validation-results.json` retains actual findings, source evidence and expected
  path/script sets.
- The source oracle independently inventories each pnpm importer (or simple own
  manifest range when no importer exists), local tsrs declarations and direct
  no-emit scripts. It does not use the candidate version resolver/matcher.
- Commands: `bun <artifacts>/validate.ts`, `bun <artifacts>/perf.ts`,
  `bun run --cwd formal verify:oxlint-workspaces`.

Sourcegraph was used only to discover public candidates. The small indexed query
hit its result cap; neither matching lines nor repositories are adoption counts.
Corpus evidence was checked against clones at immutable SHAs below.

## Real corpus

| Repository / selected root | Commit | Before | After |
|---|---|---:|---:|
| https://github.com/causalens/dara | `db80ddd75132ac8601b3e3acf7e94ba90adbf860` | 1 | 13 |
| https://github.com/petyosi/react-virtuoso | `1d7767248093345150a3c010e57c7f5fe2ff7923` | 0 | 0 |
| https://github.com/vercel/turborepo, `examples/with-mcp-servers` selected as workspace root | `3bf4291969816ed8bd0276492c59c7ce0ded648a` | 0 | 3 |

- **TP: Dara, 13 tsrs review findings.** Existing root `package.json:15` remains;
  12 children added, including `packages/ui-utils/package.json:31`,
  `packages/dara-core/package.json:64`, `packages/oxlint-config/package.json:27`.
  Each owns tsgolint v7; no local tsrs adoption. Oxlint pins need verification/
  upgrading to 1.92+ before adopting tsrs. A TypeScript alias to the TS6 package
  is not misread as canonical TS7; handoffs explicitly retain unknown TS evidence.
- **TN: Dara build scripts.** Commands such as
  `rimraf dist && tsc && vite build` and `tsc && vite build` emit/build and receive
  no separate-check replacement finding.
- **TP: Turborepo MCP example, 3 no-emit reviews.**
  `apps/mcp-client/package.json:11`,
  `packages/mcp-calculator/package.json:14`,
  `packages/mcp-file-reader/package.json:14` each owns oxlint 1.94.0 and TS 7.0.2,
  with `check-types: tsc --noEmit`. Own backend declarations are absent, so
  prerequisites require verifying/installing one; they do not claim readiness.
  Default emit/watch commands remain intact. This is a nested-example audit,
  not the parent Turborepo root's default workspace scan.
- **TN: React Virtuoso.** Catalogs resolve to legacy tsgolint 0.21.x / TS5,
  so no TS7 tsrs advice. Its `tsgo` checks and emitting `tsc` builds do not meet
  the explicit tsc no-emit rule.
- **FP/FN inventory:** independently expected sets match all 16 candidate findings,
  including source locations, scoped handoffs and severity. Fifteen additional
  child findings were absent before. No FP or remaining FN observed within this
  literal/importer inventory; this is not complete shell/installed-tool coverage.
- **Unresolved real coverage:** no audited real tsrs-adopted child positive control
  or real root/sibling adoption conflict; ordinary tests/model comparisons cover
  those conditions. Effective hoisting/config/override resolution and runtime
  equivalence remain unverified. Real catalogs/prereleases outside recognized
  version evidence may be skipped.

## Perf checkpoint

Bun 1.4.5, macOS, unbundled source imports. One unmeasured warmup per variant/case,
then 7 fresh-process samples per variant, alternating order. Warm filesystem
caches; no other agent validation/benchmarks ran concurrently. External machine
load was not controlled. Final run medians:

| Case | Analyzer ms before → after | Process wall ms before → after | `/usr/bin/time -l` max RSS MiB before → after | Target findings |
|---|---:|---:|---:|---:|
| Dara | 1053.24 → 1056.28 | 1115.39 → 1120.23 | 786.39 → 807.95 | 1 → 13 |
| React Virtuoso | 288.66 → 290.02 | 345.79 → 345.57 | 138.23 → 138.64 | 0 → 0 |
| synthetic 200 packages | 62.38 → 73.22 | 117.12 → 128.04 | 59.63 → 70.56 | 0 → 300 |

Synthetic children all own oxlint 1.95 + tsgolint7 + TS7 and an explicit no-emit
script; every other child also declares tsrs. Output grows by 100 tsrs and 200
separate-check reviews. It is not a pure equal-output traversal comparison.

The predeclared investigation trigger (real analyzer median worsening by both
20% and 20ms) did not fire. Final real timing deltas were +3.03ms/+1.35ms;
earlier checkpoints varied by a few milliseconds. This is not evidence of exact
performance equivalence or statistical significance.

Memory is not unchanged: final Dara reported +21.56MiB (~2.7%), Virtuoso +0.41MiB,
synthetic +10.94MiB. No leak or allocation cause was established. RSS is the OS
tool's reported maximum, not summed process-tree memory. Analyzer time excludes
module import; process wall includes startup. Raw samples are in `perf-results.json`.
These measurements do not establish bundled Node CLI performance or faster CI.

## Formal and regression checks

Existing optional `z3-solver` 5.4.1; experiment in the temporary directory first,
then retained as `formal/oxlint-workspaces.ts`. No new dependency/CI integration.

Finite boolean model: local oxlint/backend declarations, stable v7 evidence,
local/root adoption, local script adoption, no-emit/scope, local/current
prerequisites (including tsrs auto-detection) and dependency-driven lint gates. Not a model of arbitrary shell,
range parsing, prerelease compatibility or installed package graphs.

- Positive child-only candidate: SAT.
- Local candidate lost through gate / check without own scoped no-emit evidence:
  UNSAT.
- Ready tsrs-only check without auto-detection support: UNSAT.
- Explicitly broken borrowed-root adoption/readiness and root-only gate models:
  SAT counterexamples.
- Actual analyzer comparisons: all 256 combinations agree for local oxlint,
  backend7, TS7, local/root tsrs adoption, oxlint 1.75/1.95, no-emit and scope bits,
  with a separately adopted sibling. Expected paths and prerequisite readiness
  agree throughout.
- Model results are bounded dataflow checks, not a proof of implementation or
  migration safety. Ordinary regressions retain ownership, catalog/range/identity,
  printed-command, scope/project, prerequisite, emit and exclusion counterexamples.

Verification:

- Focused tests: 191 pass before the final alias control.
- The added 1.92 boundary case reproduced a reachable package diagnostic that
  incorrectly called oxlint 1.75 + tsrs-only + TS7 ready. It now asks for >=1.92;
  1.92 and valid tsgolint7 fallback controls remain ready. Focused rerun: 84 pass.
- `bun run lint`, `bun run audit:static`, `git diff --check`: pass.
- Full suite: 10,162 pass, 1 skip, 0 fail, 430 files.
- Optional Z3 + 256 analyzer comparisons: pass.
- Final independent real source/importer inventory: pass.
- Lint caught an obsolete optional chain after the new manifest guard; removed it.
  Existing lint is the prevention guard, with no suppression/new automation added.

No `tsc` command, upstream install/script, commit or push was executed during
this validation.
