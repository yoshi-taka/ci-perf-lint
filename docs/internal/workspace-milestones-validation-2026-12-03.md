# TypeScript/Vitest workspace milestones — 2026-12-03

## Outcome and scope

Rules: `prefer-typescript-5-performance-milestone`,
`prefer-vitest-performance-milestone`.

Root + declared workspace manifests use their own dependency/lock-importer
evidence. No inherited root/sibling version. TypeScript's existing string
`types`/`typings` exclusion is local to that manifest and does not suppress Vitest.
Unsupported protocols, unrelated aliases, unresolved catalogs and ranges that do
not establish a stage remain unknown.

Without a resolved version, TypeScript requires the whole range to be in 5.x and
below one of 5.2/5.5/5.9; choose the first milestone above its entire range.
Vitest requires the whole range to establish <3, 3.x or 4.x before recommending
3/4/5. Comparator ordering is not a version-selection heuristic.

Both collectors use the JavaScript tooling gate. TypeScript no longer requires
a heavy workflow; child-only TypeScript/Vitest declarations can open the tooling
gate even without root manifests/scripts. Other TypeScript rules, workflow
version evidence and effective execution cwd resolution are unchanged.

Findings remain `warning`; migrations remain conditional on compatibility.
Vitest 5's Node/Vite prerequisites and TypeScript declaration/option compatibility
remain explicit. The tool never executes the audited scripts.

Shared resolver limits remain: independent nested installs/overrides are not fully
resolved; child Bun evidence must be unambiguous; legacy root-only locks cannot
lend child versions. String `types`/`typings` is not a complete exports audit.

## Reproduction

- Baseline: `d50ddcc28d3c09e981bd9780914b2e9d0e67179b`.
- Candidate: this change's source/tests/formal checker, captured locally before
  commit in `implementation.tar.gz`.
- Artifacts:
  `/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/milestone-workspaces.UMykeG/`.
- `baseline/src/` extracted via `git archive`; dependencies symlinked from the
  existing tool checkout. No new dependency installation.
- `validate.ts` compares baseline/candidate via `analyzeRepository`, inventories
  the actual pnpm importers and local publishing fields independently, and checks
  path/rule sets, source lines, version text, scoped handoffs and severity.
- `validation-results.json` retains complete findings and inventoried evidence.
- `measure.ts` runs one analyzer invocation; `perf.ts` owns fresh-process paired
  sampling and creates the 200-package synthetic case. `perf-results.json` retains
  all raw samples and summaries.
- Commands: `bun <artifacts>/validate.ts`; `bun <artifacts>/perf.ts`;
  `bun run --cwd formal verify:workspace-milestones`.
- Analyzer options: `targetPath: "."`, `mode: "strict"`, `topCount: 10000`.
  Finding counts below filter to these two rule IDs.

The archive includes source/test/docs/formal inputs and the local validation/perf
scripts. The source and tests in this change are durable reproduction inputs if
the local artifacts are removed.

## Real repositories

Full shallow clones without dependency installation or upstream script execution.

| Repository/revision | Before | After | Classification |
|---|---:|---:|---|
| t3-oss/create-t3-turbo `8f945b7bb3bfb3ca8358d48b1ff0214079bc11ee` | 0 | 0 | TN: TypeScript 5.9.3; no qualifying Vitest |
| shadcn-ui/ui `c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7` | 1 | 5 | TP: root + 4 new local Vitest 3.2.7 findings |
| shadcn-ui/ui tag `shadcn@2.5.0`, commit `11267f2fed873954b2ffdd83908f729e3db1604a` | 2 | 4 | TP: root + 2 new local TS findings; Vitest root retained |

Source examples:

- Current shadcn `apps/v4/package.json:130`, helpers `:79`, react `:77`, tests `:25`:
  own Vitest importer versions are 3.2.7; recommend Vitest 4, not 5.
  Existing root finding is retained at `package.json:80`.
- Old shadcn `apps/v4/package.json:97`, `apps/www/package.json:119`:
  own TypeScript resolves 5.7.3; recommend 5.9. Existing root TypeScript
  `package.json:86` and Vitest 2.1.9 → 3 (`package.json:80`) remain.
- Old shadcn `packages/shadcn` uses TypeScript 4.9.5 and receives no 5.x advice.
- Current t3 TypeScript 5.9.3 and shadcn TypeScript 5.9.2 remain unflagged.
- Current shadcn registry declares a publishing `types` field but is also already
  on TS 5.9.2; it is not an isolated real positive test of the publishing exemption.
  The isolated root/child publishing controls are ordinary regressions.

Across the independently inventoried pnpm importers, all 9 candidate findings
match expected rule/path sets, with no FP or remaining FN observed within that
inventory. Six child findings were missed before. This does not establish complete
coverage of indirect installs/overrides or unknown versions.
Real npm/Yarn/Bun positive cases were not audited here; common resolver format
tests and earlier workspace integration coverage remain available.

## Mid-task performance check

Bun 1.4.5 on macOS; same machine and repository SHAs. No other agent tests/benchmarks
were run concurrently with these samples. External machine load was not controlled.
One unmeasured warmup per variant/case; 7 fresh processes per variant/case;
alternate baseline/candidate ordering each round. Filesystem caches are warm:
this is not a cold-disk benchmark.

Report medians, not statistical significance or guaranteed bounds:

| Corpus | Analyzer ms before → after | Process wall ms before → after | `/usr/bin/time -l` max RSS MiB before → after | Target-rule findings |
|---|---:|---:|---:|---:|
| t3 (14 manifests) | 141.17 → 141.40 | 197.57 → 196.38 | 135.67 → 136.67 | 0 → 0 |
| current shadcn (7 manifests) | 1180.91 → 1182.90 | 1240.85 → 1240.25 | 325.14 → 324.25 | 1 → 5 |
| synthetic 200 workspaces | 40.76 → 47.85 | 95.40 → 104.10 | 53.78 → 63.06 | 0 → 333 |

Analyzer time excludes module import; external process wall time includes startup.
RSS is the platform tool's reported maximum, not summed process-tree memory.
Synthetic input has 200 children, each TS 5.8.3 + Vitest 4.0.0, every third child
publishing types, and an up-to-date root. Its 133 TS + 200 Vitest diagnostics account
for expanded useful output; the delta is not a pure no-output traversal comparison.

Predeclared investigation threshold: a real-repository median increase of both
20% and 20ms. Neither real case met it. Real analyzer deltas were +0.23ms/+2.00ms;
synthetic +7.09ms and +9.28MiB RSS. The limited sample shows no material real-corpus
regression, not universal performance equivalence or an upstream CI speedup.
These runs use unbundled Bun imports, not bundled Node CLI execution.

## Formal and ordinary checks

Existing optional Z3 5.4.1; temporary experiment first, retained in
`formal/workspace-milestones.ts`. No new production dependency or CI integration.

Model scope: exact TS 5.x minor categories, nonnegative Vitest major categories,
local declaration/publishing bits and dependency-driven tooling gates. Other gate
evidence, arbitrary ranges and package-manager graph resolution are outside it.

- TS child-only and Vitest positive controls: SAT.
- Gate disagreement or target not newer than eligible local version: UNSAT.
- Intentionally borrowed root publishing exemption / root-only gate: SAT.
- This is a model result, not a proof of parser or TypeScript implementation.
- Connect to the actual analyzer over 324 root/child combinations:
  TS `{unknown, 5.8.3, 5.9.3}`, Vitest `{unknown, 4.1.0, 5.0.0}`, independent
  root/child publishing bits, plus an up-to-date sibling. Expected paths,
  version-stage advice and severity agree in all cases.
- Ordinary regressions include early/middle/later TS targets, all Vitest stages,
  range-order/cross-stage unknown cases, local catalogs/importers, child-only
  gates, malformed siblings, exclusions and real publishing-scope counterexamples.

Verification:

- Focused tests: 157 passed.
- `bun run lint`, `bun run audit:static`, `git diff --check`: pass.
- `bun run test`: 10,115 passed, 1 skipped, 0 failed, 428 files.
- Optional Z3 model + 324 analyzer comparisons: pass.
- Real source/importer inventory: pass.

No upstream script, compiler or workload was run. No commit or push performed
during this validation; no upstream CI runtime benefit measured.
