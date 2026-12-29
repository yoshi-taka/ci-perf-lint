# Formal models

## Blood-native checks

Finite Boolean decision models, evidence ordering/combining, CircleCI filter
rules, and the SourceCache publication reachability model now run in Blood with
plain `blood test` (`src/formal_models_tests.blood`). They need no Lean,
Z3, Java, or external solver and run in the normal test suite/CI.

The Lean/Alloy/TLA+/Z3 material below is retained as reference specifications
and for models not yet ported to Blood. The old TypeScript/Bun harness scripts
referenced below were removed with the TypeScript implementation.

## Historical TypeScript verification

The following sections describe the harness at `9219b1a`. Run these commands
only in a checkout of that revision. Current CI runs the Blood tests above.

### Lean pilot: evidence, gates, and finding retention

Run `bun run verify:formal` with Lean **4.35.0** installed (elan reads
`formal/lean-toolchain`), or set `LEAN_BIN=/absolute/path/to/lean`.
Lake builds native generators; a working native C compiler/linker is required
(included in the official Lean distribution used here). No Mathlib, external
Lake dependencies, or generated fixtures.
`LEAN_BIN` selects the sibling `lake`; `LAKE_BIN` overrides that selection.
The runner checks the compiler actually selected by `lake env lean --version`
against `formal/lean-toolchain`.
Individual checks: `bun run verify:formal:evidence`, `bun run verify:formal:gates`,
or `bun run verify:formal:gate-expr`.
Retention checks: `bun run verify:formal:retention`.
The former `formal` job ran these verifiers.

## Incremental verification

The separate exploratory source-audit check runs entirely on Bun + Z3/WASM:

```sh
bun install --cwd formal --frozen-lockfile
bun run --cwd formal verify:source
```

After that isolated install, `bun run verify:source-audit` is an equivalent root
shortcut. Optional type-aware checking:
`bunx --no-install oxlint --type-aware --type-check --deny-warnings formal/import-audit.ts`.

`formal/package.json` and its lock isolate the optional `z3-solver` dependency
from root installs, the product, and ordinary CI. Python is not required.
The script terminates Z3 workers in `finally`, treats unknown/timeouts as failure,
and checks the native
import eligibility model with Z3 and compares current TypeScript on all 128
Boolean inputs, plus size-threshold properties and 906 concrete size inputs.
It also compares real AST extraction and barrel traversal on all 512 directed
three-node graphs with a fixed 99-reference baseline (bounded graph evidence).
Parser correctness and discovery are outside that model;
ordinary source-import tests cover concrete syntax and repository behavior.
This check is not part of the Lean `verify:formal` command or CI.

### Source-audit models: Lean, Alloy, TLA+

Optional local experiment (no automatic download/global installation or new CI job):

```sh
LEAN_BIN=/path/to/lean-4.35.0/bin/lean \
JAVA_BIN=/path/to/java \
ALLOY_JAR=/path/to/org.alloytools.alloy.dist.jar \
TLA_JAR=/path/to/tla2tools.jar \
bun run --cwd formal verify:models
```

- `SourceAudit.lean`: seven axiom-audited theorems for exact eligibility,
  arbitrary-natural strict thresholds/capping, root exclusion and duplicate
  membership. No `sorry`. The runner compares 128 eligibility and 906 count
  cases with current TS and requires a deliberately wrong cap to fail proof.
- `SourceResolution.als`: exact-path precedence, uniqueness and ambiguous-leaf
  behavior up to five files/requests. Positive unique/ambiguous witnesses and a
  deliberately broken resolver distinguish meaningful checks from empty scopes.
  The runner also compares all 32 subsets of five concrete path candidates with
  the actual `resolveSourceReference` helper. This is not full TS config resolution.
- `SourceCache.tla`: atomic promise publication for three concurrent one-shot
  callers, one context and eventual completion. TLC checks 15 reachable states,
  at-most-one start, no premature result, and progress under weak fairness of
  completion. A delayed-publication mutant must violate at-most-once. The normal
  Bun regression checks actual promise identity, read count, concurrent completion
  and fresh facts across contexts. Rejection is abstracted as settlement; hanging
  I/O, cancellation, multiple worker threads and reentrant callbacks are excluded.

### CircleCI when/unless step expansion (local, optional)

`bun run verify:circleci-syntax` runs `CircleCiSyntax.lean` and compares nine
when/unless conditions with the real condition evaluator. Lean proves the
when/unless inclusion rules and Boolean operator laws. It is model evidence,
not a proof of the YAML parser or full CircleCI condition language.

### CircleCI branch/tag trigger overlap (local, optional)

`bun run verify:circleci-filters` runs `CircleCiFilters.lean` and compares 17
branch/tag filter combinations with the real workflow-graph helper. Lean proves
ignore precedence, only-set restriction, symmetry, tag-filter requirement, and
that ignoring `ignore` is unsound. It is model evidence plus differential
testing, not a proof of CircleCI behavior or YAML parsing.

### npm script expansion / duplicate Prettier check (local, optional)

`bun run verify:npm-scripts` runs `NpmScriptExpansion.lean` and compares its
8 bounded expansion cases with the real TypeScript helper. Lean checks depth-bounded
termination (including cycles) and the exact duplicate criterion; the bridge also
confirms a scope-insensitive mutant disagrees. It is model evidence plus differential
testing, not an implementation proof.

Run Z3 separately with `bun run verify:source-audit`. The four tools answer
different questions; their results do not combine into a whole-program proof.

### Workspace / orb / Docker stage changes (local, optional)

`bun run --cwd formal verify:new-changes` checks the workspace split, Gradle
module count, JavaScript gate, and Docker stage reachability changes with
Lean, Alloy, TLA+, and Z3. It also compares the real Docker reachability helper
against an independent closure oracle for all 64 four-stage graphs × 4 target
aliases. Set `LEAN_BIN`, `JAVA_BIN`, `ALLOY_JAR`, and `TLA_JAR` as in the
source-audit models. This is bounded model evidence plus differential tests, not
a proof of TypeScript or YAML-parser equivalence. See
`docs/internal/formal-verification-workspace-orb-docker-2026-11-27.md`.

### Cache-key OS decision (local, optional)

`bun run --cwd formal verify:cache-key` runs
`formal/cache-key-missing-runner-os.ts` with Z3. It checks the Boolean decision
contract of `shouldFlagCacheKey` (accept only multi-OS, cache-enabled, ungated,
non-OS-discriminating keys; abstain on unresolved step-output keys), includes a
positive witness and two broken-model controls, and compares all 96 Boolean x
resolution inputs with the TypeScript function. This is a post-parse Boolean
model: matrix expansion, condition evaluation, YAML parsing and key parsing are
outside it and are covered by ordinary tests instead.

### Prek-over-pre-commit decision (local, optional)

`bun run --cwd formal verify:prek` runs `formal/prefer-prek-over-pre-commit.ts`
with Z3. It checks that the per-job decision requires pre-commit evidence,
excludes every prek form, always reports pre-commit without prek, includes a
positive witness and two broken-model controls, and compares all 16 Boolean
inputs with `shouldPreferPrek`. This is a post-parse Boolean model: command
parsing, workflow structure and prek compatibility are outside it and are
covered by ordinary tests instead.

### Large checkout parallel checkout recommendation (local, optional)

`bun run --cwd formal verify:parallel-checkout` runs
`formal/prefer-parallel-checkout-for-large-checkout.ts` with Z3. It checks that
the warning requires all five evidence gates (large checkout, supported hosted
Linux/macOS runner, checkout present, no existing checkout.workers config, no
sparse-checkout), includes a positive witness and two broken-model controls,
and compares all 32 Boolean inputs with `shouldRecommendParallelCheckout`.
File counting and git-config parsing are outside the model and covered by
ordinary tests.

### Parallel submodule fetch recommendation (local, optional)

`bun run --cwd formal verify:parallel-submodule-fetch` runs
`formal/prefer-parallel-submodule-fetch.ts` with Z3. It checks that the warning
requires all five evidence gates (multiple submodules, enabled job, supported
hosted runner, checkout fetching submodules, no visible parallel fetch
configuration), includes a positive witness and two broken-model controls, and
compares all 32 Boolean inputs with `shouldRecommendParallelSubmoduleFetch`.
`.gitmodules` counting, runner resolution and git-config parsing are outside
the model and covered by ordinary tests.

### Apple cross-compile on macOS runner (local, optional)

`bun run --cwd formal verify:apple-cross-compile` runs
`formal/prefer-linux-cross-compile-for-apple-build.ts` with Z3. It checks that
the warning requires all five evidence gates (hosted macOS, build-only, explicit
Apple cross target, no macOS-specific work, no opaque execution), includes a
positive witness and two broken-model controls, and compares all 32 Boolean
inputs with `shouldFlagAppleCrossCompileOnMacos`. Command parsing and runner
resolution are outside the model and covered by ordinary tests.

### Blood-only rule gates (local, optional)

Blood-only rules have no TypeScript reference implementation, so these Z3 models
check the post-parse Boolean gate contracts and are paired with the Blood unit
tests that cover parsing/path/version cases:

- `bun run --cwd formal verify:missing-blood-cache` — warning requires Blood
  check/test/build evidence and an enabled cache step covering the portable cache
  paths; disabled/reusable jobs and non-covering paths stay quiet. Blood tests
  cover command/path/Windows guidance.
- `bun run --cwd formal verify:reftable-checkout` — warning requires known,
  >=1000 refs plus full-history checkout on an eligible non-Windows hosted job
  without explicit ref-storage input or prior reftable config. Blood tests cover
  checkout version parsing, config command parsing, thresholds and abstention.
- `bun run --cwd formal verify:submodule-filter` — warning requires explicit
  non-empty filter + submodules on an eligible non-Windows hosted checkout.
  Blood tests cover input parsing and version handling.

Each script includes positive/negative witnesses, broken-model controls and
exhaustive Boolean comparison with its small reference decision function. The
models do not parse YAML or prove the Blood implementation; ordinary Blood tests
bridge those layers.

### Fast Cache Action recommendation (local, optional)

`bun run --cwd formal verify:fast-cache-action` runs
`formal/prefer-fast-cache-action.ts` with Z3. It checks that a finding requires
actions/cache usage that runs under the effective cache-mode, excludes jobs
already using Fast Cache Action, includes a positive witness and two broken-model
controls, and compares all 8 Boolean inputs with `shouldPreferFastCacheAction`.
Action-reference parsing and cache-mode resolution are outside the model and
covered by ordinary tests.

### node_modules cache with npm ci (local, optional)

`bun run --cwd formal verify:node-modules-cache` runs
`formal/node-modules-cache.ts` with Z3. It checks that the per-job decision
requires a node_modules restore and an npm ci run, excludes guarded installs,
includes a positive witness and two broken-model controls, and compares all 8
Boolean inputs with `shouldFlagNodeModulesCache`. Command parsing and step
ordering are outside the model and covered by ordinary tests.

### Per-run cache key severity (local, optional)

`bun run --cwd formal verify:cache-key-per-run` runs
`formal/cache-key-per-run.ts` with Z3. It checks that warnings require a
dependency cache, a per-run key and no restore-keys; that findings require the
first two; that a fallback finding is never a warning; and that both severities
have witnesses. Two broken-model controls and all 8 Boolean inputs are compared
with `perRunCacheKeySeverity`. Path matching and key parsing are outside the
model and covered by ordinary tests.

### CI condition literals (local, optional)

`bun run --cwd formal verify:condition-comparisons` runs
`formal/ci-condition-comparisons.ts` with Z3. It models one literal kind per
comparison and checks that the cache-hit rule flags exactly the impossible
false values, the output rule flags exactly Boolean literals, quoted true is
never flagged, both rules have witnesses, and two broken-model controls are
detected. All 5 literal kinds are compared with the TypeScript classifiers.
The same file models `stepConditionIsStaticallyDisabled`: an explicit false, or
a provably false `cache-hit` equality that is not inside an `||` and not
negated. It includes a broken control that ignores those exceptions and compares
16 Boolean inputs with the TypeScript function. Regex parsing and workflow
structure are outside the model.

### Matrix artifact name collision (local, optional)

`bun run --cwd formal verify:matrix-artifact-name` runs
`formal/matrix-artifact-name.ts` with Z3. It checks that every accepted upload
is a multi-leg matrix upload with a static name and no matrix gate, includes a
positive witness and two broken-model controls, and compares all 32 Boolean
inputs with `shouldFlagMatrixArtifactName`. Matrix expansion, condition
evaluation and name parsing are outside the model.

### Docker GHA cache export/import (local, optional)

`bun run --cwd formal verify:docker-gha-cache` runs `formal/docker-gha-cache.ts`
with Z3. It checks that a finding is always an exported scope that is not
imported, that an unmatched export is always reported, includes a positive
witness and a broken-model control that ignores the import, and compares all 4
Boolean inputs with `shouldFlagUnmatchedCacheExport`. Cache value parsing and
cross-workflow use are outside the model.

### Matrix shard denominator (local, optional)

`bun run --cwd formal verify:shard-matrix` runs `formal/shard-matrix.ts` with
Z3. It checks that a finding has both values and they differ, that equal known
values are never reported, includes a positive witness and a broken-model
control that ignores the inequality, and compares all 36 presence x value
combinations with `shardDenominatorMismatches`. Command parsing and matrix
expansion are outside the model.

### Dockerfile apt upgrade (local, optional)

`bun run --cwd formal verify:apt-upgrade` runs `formal/apt-upgrade.ts` with Z3.
It checks that a finding is an upgrade action that is not simulated, includes a
positive witness and a broken-model control that ignores simulation, and
compares all 12 action x simulation combinations with `aptUpgradeIsWasteful`.
Shell parsing and Dockerfile instruction collection are outside the model.

### Service-container fixed sleep (local, optional)

`bun run --cwd formal verify:service-sleep` runs `formal/service-sleep.ts` with
Z3. It checks that warnings require a finding and a long sleep, that a
long-sleep finding is always a warning, includes witnesses for both severities
and two broken-model controls, and compares all 8 Boolean inputs with
`serviceSleepSeverity`. Shell parsing and the thresholds are outside the model.

### Reusable matrix duplication (local, optional)

`bun run --cwd formal verify:reusable-matrix` runs
`formal/reusable-matrix.ts` with Z3. It checks that an accepted reusable call
has a matrix, multiple legs and no matrix reference, includes a positive
witness and two broken-model controls, and compares all 8 Boolean inputs with
`shouldFlagReusableMatrix`. Matrix expansion and expression parsing are outside
the model.

### pnpm lockfile dependency entries (local, optional)

`bun run --cwd formal verify:pnpm-lockfile` runs `formal/pnpm-lockfile.ts` with
Z3. It models one dependency entry's shape (string or object, version field,
exact text), checks that only exact text from a string entry or an object's
version field is evidence, includes a positive witness and two broken-model
controls (accepting any string, ignoring the version field), and compares 12
concrete entries with `pnpmDependencyVersion`. Document selection, tab
normalization and YAML parsing are outside the model and covered by ordinary
tests.

### Workflow input condition types (local, optional)

`bun run --cwd formal verify:workflow-input-condition` runs
`formal/workflow-input-condition.ts` with Z3. It models the declared input type,
usage class and `github.event.inputs` flag, checks each accepted combination,
proves that a bare string input is not flagged, includes witnesses and a broken
control that ignores event-input stringification, and compares all 40 inputs
with `workflowInputConditionIsBroken`. Expression parsing is outside the model.

### Buildkite parallelism (local, optional)

`bun run --cwd formal verify:buildkite-parallelism` runs
`formal/buildkite-parallelism.ts` with Z3. It checks that a finding requires
parallelism without a split signal, that severity follows command opacity,
includes witnesses for both severities and two broken-model controls, and
compares all 8 Boolean inputs with `buildkiteParallelismSeverity`. Command
tracing and plugin detection are outside the model.

### npm audit scope (local, optional)

`bun run --cwd formal verify:npm-audit-scope` runs `formal/npm-audit-scope.ts`
with Z3. It checks that GitHub documents need the push/PR trigger and a
non-security workflow name, that non-GitHub documents do not consult those
fields, includes a positive witness and two broken-model controls, and compares
all 32 Boolean inputs with `shouldFlagNpmAudit`. YAML parsing and command
evidence are outside the model.

### Docker load (local, optional)

`bun run --cwd formal verify:docker-load` runs `formal/docker-load.ts` with Z3.
It checks that a finding loads the image, has resolved tags and is unused later;
the full positive combination is always reported; two broken-model controls
detect ignoring later use and ignoring unresolved tags; and all 8 Boolean inputs
are compared with `shouldFlagUnusedLoadedImage`. Command parsing is outside the
model.

### Mutation runner models (local, optional)

The Stryker-replacement runner has its own bounded models; they are not part of
`verify:formal` or CI.

- `MutationRunner.lean`: splice prefix/suffix preservation and the no-op
  characterization for `applyMutant` (runner.ts shares that function). It also
  models temp paths as segment lists: worker sandboxes are disjoint, mutant temp
  dirs are injective in `(worker, index)`, and cleanup removes every path owned
  by a run. It models `List Char`; the implementation slices UTF-16 code units,
  so astral characters and AST/process behavior are outside the model. Cleanup
  assumes the child honors `TMPDIR`; a runner SIGKILL is covered only by the
  next run removing the stale root.
- `MutationIntervals.als`: empty-expression filter. A CallExpression candidate is
  dropped when another site lies inside its interval; other sites are never
  dropped. Scope is five atoms per signature. A deliberately broken filter is
  checked with `expect 1`; the three normal checks use `expect 0`.
- `MutationLifecycle.als`: terminal outcomes (completed, failed, timed out)
  remove all live temp dirs and restore the original source; unrelated temp
  dirs survive cleanup. Broken timeout and over-broad cleanup variants are
  checked with `expect 1`.
- `mutation-models.ts`: Bun + Z3 bridge over concrete mutants generated from
  `src/finding-grouping.ts` and `src/cli-option-resolver.ts`. It checks splice
  bounds, the no-op condition, the filter postcondition, and concrete temp-path
  injectivity/containment. Planted violations must be SAT so the encoding is not
  vacuous.
- `RegexMutator.lean` and `RegexAnchor.als`: Boolean decision rules for regex
  level-1 mutation (predefined-class involution, anchor removal length, and the
  requirement that a two-character anchor removal starts an alternative). Lean
  proves the rules; Alloy checks them in a three-flag scope and rejects a broken
  rule. `regex-models.ts` bridges the table to `anchorRemovalLength` and finite
  flip cases with Z3. Full regex parsing and weapon-regex parity are **not**
  formalized. Equivalence evidence: 1,444 repository/curated patterns, 3,564
  random valid patterns, and 14,290,326 exhaustive (pattern, flag) checks from
  grammar enumeration, all with zero mismatches (one empty-pattern difference
  found and fixed).

```sh
LEAN_BIN=/path/to/lean-4.35.0/bin/lean
JAVA_BIN=/path/to/java
ALLOY_JAR=/path/to/org.alloytools.alloy.dist.jar
"$LEAN_BIN" formal/MutationRunner.lean
"$JAVA_BIN" -jar "$ALLOY_JAR" exec -o "$TMPDIR/alloy-mutation" -f formal/MutationIntervals.als
"$JAVA_BIN" -jar "$ALLOY_JAR" exec -o "$TMPDIR/alloy-lifecycle" -f formal/MutationLifecycle.als
bun install --cwd formal --frozen-lockfile   # z3-solver
bun run --cwd formal verify:mutation
"$LEAN_BIN" formal/RegexMutator.lean
"$JAVA_BIN" -jar "$ALLOY_JAR" exec -o "$TMPDIR/alloy-regex" -f formal/RegexAnchor.als
bun run --cwd formal verify:regex
```

### Fuzzer models (local, optional)

`FuzzCoverage.lean` proves the retention branch invariants (new coverage is
retained, known coverage is skipped, seen/corpus grow monotonically).
`FuzzRetention.als` checks the full decision rule with a broken-rule control,
and `fuzz-models.ts` bridges the boolean table to `retainCoverage` plus mutation
length/determinism bounds. Fuzzer search quality and timeout supervision are
not formalized.

The JSON guard models cover the fuzz-target crash class where `JSON.parse`
returns `null`/an array/a primitive and the target reads a field anyway.
`FuzzJson.lean` proves the guard contract: accepted values are objects, every
non-object is rejected, and field lookup requires acceptance.
`FuzzJson.als` checks the decision rule over all six JSON value classes with
three broken-guard controls (missing null check, missing array check,
`typeof`-only check). `fuzz-json-models.ts` proves the Z3 class partition and
runs `parseJsonObject` on concrete JSON literals.
`test/fuzz-json-guard.test.ts` checks every `fuzz/*.fuzz.mjs` manifest for
direct `JSON.parse` and unit-tests the shared guard, so the model is connected
to the call sites. Non-JSON values, prototypes and accessors are outside the
model; guard completeness is not "all JS semantics".

```sh
"$LEAN_BIN" formal/FuzzCoverage.lean
"$LEAN_BIN" formal/FuzzJson.lean
"$JAVA_BIN" -jar "$ALLOY_JAR" exec -o "$TMPDIR/alloy-fuzz" -f formal/FuzzRetention.als
"$JAVA_BIN" -jar "$ALLOY_JAR" exec -o "$TMPDIR/alloy-fuzz" -f formal/FuzzJson.als
bun run --cwd formal verify:fuzz
bun run --cwd formal verify:fuzz-json
```

The ordinary mutation tests check that applied mutants keep the original prefix
and suffix and are never no-ops. None of these checks establishes process
isolation, timeouts or mutation-score correctness.

Finite Alloy/TLC exploration is bounded evidence. Lean proves the stated model
properties generally, **not implementation equivalence**. Ordinary tests link the
model to real AST extraction, resolver/cache behavior and all four CI entrypoints.
New models remain local/optional, separate from the existing four-model Lean CI.
Logs and Alloy receipts are retained in the temporary evidence directory printed
by `verify:models`; a timeout/tool failure is not a successful verification.

`lake build` checks proofs with warnings as errors and builds the four executables.
Lake reuses unchanged checked artifacts in ignored `formal/.lake/`; CI caches
`formal/.lake/build`, keyed by OS, architecture, toolchain, configuration and sources,
with a compatible-prefix fallback. Lake revalidates restored build dependencies.
Treat build caches as trusted executable artifacts, not independent proof certificates.
Delete/move the build directory for a clean recheck when investigating cache integrity.

Every invocation requires all source-declared `#print axioms` reports in fresh or
replayed Lake diagnostics and rejects `sorryAx`. No prebuilt-check bypass exists.
The aggregate runner builds first, then uses at most two isolated TS verifier
processes; workers also revalidate their Lake targets. Case generation and comparisons
with current TS run **every time**: neither JSONL nor differential results are cached.
Native generation replaces repeated elaboration via `lean --run`, not proof checks.

Set `CI_PERF_LINT_FORMAL_TIMINGS=1` for toolchain/build/generation/total timings.
Run `FORMAL_INTEGRATION=1 bun run test test/boundary-formal-runtime.test.ts` with
Lean installed to check real cache hits, source invalidation, false proofs, and
untracked `sorry` rejection. CI runs this explicitly; ordinary tests skip that case.

Local macOS ARM64 measurements (Lean 4.35.0; three sequential runs per warm
configuration): original total 10,754/10,943/10,913 ms (median 10,913), optimized
2,135/2,105/2,091 ms (median 2,105; ~81% reduction). One optimized clean-build
end-to-end run took 5,300 ms. All four native JSONL outputs were byte-identical
to `lean --run` after removing compile-time audit lines. These are verification
command timings, **not whole-CI speedups**: installation, cache transfer and the
additional safety integration test are excluded.

To add a model, register its executable/root in `lakefile.toml`, its mapping in
`scripts/formal-runtime.ts`, and its TS bridge in `scripts/verify-formal-all.ts`.
Include source-declared axiom audits and exact case-count assertions in the bridge;
keep TS comparisons uncached. Add a focused package script if useful.

## Scope and evidence

Source: `src/rules/shared/evidence.ts`, lines 36–69 at
`6d16a3ef435fd6b9c69682b8e88e63a3d2903b33`.
`priority` models both TS rank tables, `foldl updateBest` models the mutable
`best` loop, and `Graded` preserves the returned metadata.

- `minimum_exact`: acceptance matches an independent, explicit threshold table.
- `minimum_preserves_metadata`: strength and signals are unchanged.
- `minimum_monotone`: raising the threshold cannot enable acceptance.
- `fold_priority`: aggregation computes the maximum rank for any finite list.
- `combine_exact`: returns strong iff present, else medium iff present, else weak.
- `equal_threshold_accepted`: catches the strict-comparison boundary mutation.

The verifier first checks proofs with warnings treated as errors, then executes
the Lean model and compares **9,895** JSONL cases against the real TS functions:
54 threshold/metadata cases and all 9,841 strength lists of lengths 0–8.
Each printed theorem's axioms are reported; `sorryAx` is rejected.

## Trust boundary

This is a proved model plus differential testing, **not a proof of TS equivalence**.
Typed, immutable inputs only: invalid JS values, getters/proxies, allocation failure,
and signal-array identity are outside the model (the bridge checks TS identity).
TS ranks are small exact integers, so Lean naturals introduce no rounding difference
in this domain. A source change requires re-review of the model and rerunning tests.

Review status: author-reviewed only; independent review is still outstanding.
Do not count this as independently accepted coverage.
The strict-comparison mutation, an always-false gate, or an always-weak aggregator
would contradict the exact specifications, unlike a vacuous output-type theorem.

## Gate pruning and no-loss guards

`Gates.lean` models the state/skipped-status projection of
`src/repository-diagnostics/gate-pruning.ts`. The bridge calls that real TS helper
directly. For eager gate evaluation it exposes private leaf detectors from a
temporary copy of `gates.ts`, changing only import paths and the export list.
No detector or scheduling logic is substituted. Temporary files are cleaned up.

The Lean and TS executions agree on **4,096 cases**: all 64 topologically numbered
four-node DAGs × 16 initial Boolean states × four roots. All calls finish within
the model's explicit fuel bound. An independent BFS oracle checks reachability;
the bridge also checks skipped reasons, derivedFalse entries, and untouched gates.
Initial results are resolved, observability is empty, and reason equals root as
in production callers; other initial metadata states are outside this comparison.
Every reachable descendant must now be false **and skipped**, including paths
through false intermediates. Gates outside the reachable set must be untouched.

Lean checks `star_safe` for all Boolean assignments and `chain_cleared` for the
former three-node counterexample. These are not a universal proof for all DAGs;
the exhaustive differential comparison covers four-node, topologically numbered
DAGs. Ordinary TS tests additionally cover cycles, duplicate edges, repeat calls,
and existing observability reasons.

### Independent detector scheduling

Build-config and framework evidence do not imply the broad tooling heuristic.
Those two gates are now evaluated independently; only linting and package-script
gates retain the tooling prerequisite. The verifier compares all five JS gate
values with eagerly scheduled leaf detectors across **36 real repository shapes**:
all 24 recognized build-config filenames, independent framework/lint signals,
deployment/package-script evidence, Rust/empty controls, and the webpack regression
with and without a root package.json.

In every shape it also compares normal `analyzeRepository` findings for
`ts-loader-fork-ts-checker` against direct collector execution. The positive
webpack case must produce one finding even without package.json; adding an empty
package.json must not change those findings. This detects scheduling omissions,
not bugs shared by both uses of the same leaf detector.

`no_loss_with_prerequisite` proves the abstract optimization safe **under**
`child=true → parent=true`. `missing_prerequisite_counterexample` shows why the
assumption is necessary; it does not assert a remaining production defect.

### Regression entry points

- `test/boundary-gate-pruning.test.ts`: exhaustive traversal and metadata checks.
- `test/analyze-repository-gate-no-loss.test.ts`: 24 direct-vs-gated diagnostic
  cases across four webpack extensions, package.json presence, and unsafe/safe
  loader modes. Absence cases also reject skipped/failed collector telemetry.
- `.github/workflows/ci.yml`: ordinary tests plus Lean proof/model/TS comparisons;
  Lean is pinned by `lean-toolchain`, and the elan bootstrap is checksum-verified.

Green now requires corrected no-loss behavior, not reproduction of known failures.
Independent review remains outstanding for this pilot.

## Ordered gate-expression semantics

`GateExpr.lean` models `collector-types.ts` result evaluation and `gate-expr.ts`
simplify/flatten operations at `c31cf22`. Production behavior is unchanged.
The specified policy is **ordered fail-fast**, not commutative Boolean logic:

| Left operand | AND | OR |
|---|---|---|
| resolved false | resolved false | right operand |
| resolved true | right operand | resolved true |
| skipped/error | left operand, same reason | left operand, same reason |

NOT flips only resolved values; skipped/error and their reasons remain unchanged.
The first unresolved operand wins, even if a later error or decisive Boolean
exists. Legacy selection precedence is expression, nonempty gates array, single
gate, then unrestricted true. Empty arrays fall through to the single gate.

### Universal model proofs

- `simplify_preserves_result`: deduplication and double-negation elimination
  preserve the **exact** result, including arbitrary reason strings, for all
  finite ASTs and assignments. The model also preserves TS's intentional failure
  to recognize NOT nodes in `gatesEqual`.
- `flattenAnd_preserves_result` / `flattenOr_preserves_result`: reassociation,
  without operand reordering, preserves the exact result for all finite ASTs.
- `resolved_agrees_with_boolean`: the result evaluator matches ordinary Boolean
  evaluation when all gates are resolved. The Boolean API's missing=false default
  is not a semantics for skipped/error; in particular, NOT skipped must not enable
  a collector as NOT false would.
- `not_skipped` / `not_error`: negation cannot turn an unresolved atom into true.

### Counterexamples and policy boundary

Lean proves ordering counterexamples: skipped OR true differs from true OR skipped;
error AND false differs from false AND error. Distribution can change a resolved
false into an error by evaluating an operand previously bypassed by short-circuiting.
These prohibit otherwise familiar Boolean rewrites under the existing policy.
They do **not** establish an active diagnostic omission: the currently registered
OR expression uses Husky/tooling gates, both resolved by the current collector.
Changing to an order-independent unknown/error policy needs a separate decision.

### Executable comparison

The bridge checks **26,752** expression/assignment pairs: all 411 ASTs of sizes
1–5 over three gates plus seven targeted deeper ASTs, across all 64 assignments
of false/true/skipped/error. Reasons differ by gate, so incorrect provenance is
observable. For each pair it compares the real public collector evaluator, all
three transformed AST shapes, and all transformed results against Lean.
Another **7,744** legacy list cases cover lengths 0–4, including repeats and empty
lists, and agreement with `gateExprFromLegacy`. **3,344** fully resolved expression
cases additionally compare Boolean and traced evaluation results.

`test/boundary-gate-result-semantics.test.ts` independently checks the result table,
counterexamples, distinct reasons, transform invariance, legacy precedence, and
actual right-operand reads. Lean's model is pure and total, so its proofs do not
claim evaluation-count, getter/proxy, trace-shape, or resource-exhaustion guarantees.

## Finding retention: selection, suppression, aggregation

`FindingRetention.lean` models the scope/mode predicates, scope repair, strict
fallback severity promotion, path:line deduplication, and per-rule caps in
`repo-finding-utils.ts`, `severity-promotion.ts`, and `refiner-pipeline.ts` at
`67fd8ce`. The bridge preserves the actual `repo.ts` ordering rather than silently
substituting a desired one: scope selection, promotion, scope repair, mode
selection, action prioritization, sorting, then reporter aggregation.

### What is proved universally

- `selection_exact`: an input occurrence survives the joint predicate iff its
  scope and mode permit it. Exploratory retains every severity; if both low-level
  scope flags are true, workflowOnly has precedence (not a claim about CLI inputs).
- `scope_fix_idempotent`: scope repair can safely be applied twice.
- `promotion_preserves_tokens`: promotion cannot add/drop/reorder occurrences.
- `dedup_no_fabrication`, `dedup_key_coverage`, `dedup_keys_unique`: dedup retains
  input representatives, preserves every previously unseen path:line class, and
  emits no duplicate class. **This is not per-rule completeness.** A trivial
  always-empty implementation would fail the coverage theorem.
- `implied_head_survives`: a cap step always keeps an implied-rule occurrence,
  regardless of its accumulated count. This is not a complete proof of cap quotas.

### Counterexamples, not silently repaired policies

The existing dedup key intentionally ignores rule ID and column. For two findings
on the same path:line, `[suggestion(rule-a), warning(rule-b)]`, dedup then strict
mode filtering yields `[]`, while filtering then dedup yields the warning. Lean
proves this counterexample; the ordinary exploratory-mode commutativity test was
renamed to describe its identity-filter assumption. The cap/dedup test now uses
a genuine counterexample: `[line1, line1, line2]` with cap=2 yields one or two
survivors depending on ordering.

Scope selection also differs before/after repairing an undefined scope with a
repository source. These witnesses use valid synthetic diagnostics; **no active
registered-rule/end-to-end omission is claimed**. Neither the cross-rule dedup
policy nor production pipeline order has been changed by this verification work.
A policy change and a corresponding no-loss regression guard need separate approval.

### Executable checks and limits

**14,040** cases cover all 585 diagnostic sequences of lengths 0–3 over eight
prototypes, both modes, four scope-flag combinations, and three cap/implied-ID
configurations. They include co-location, distinct rules/columns, missing/explicit
scopes, repository provenance, Unicode paths, duplicate classes, zero caps, implied
exemptions, and fallback promotion. Exact survivor tokens and suppression warning
counts/messages are compared with Lean. Map/promotion metadata and input immutability
are checked too. Score prioritization/sorting must preserve the selected multiset;
their score/order algorithms are not formally modeled here.

Reporter grouping has an **independent executable conservation oracle, not a Lean
model/proof of the full grouping implementation**. Every selected occurrence must
appear in exactly one aligned member group, with the earliest member index and
its message, handoff, and location retained. Mixed scopes/workflows/job names are
exercised. `test/boundary-finding-retention.test.ts` additionally checks repeated
references to the same diagnostic object, preserving multiplicity.

This does not cover detector completeness, implication suppression, shared-diagnostic
aggregation, rendered text, intentional top-N display truncation, arbitrary cap
numbers outside nonnegative integers, or all possible reporter keys. Counterexample
assertions document present behavior; green does not mean global losslessness.
