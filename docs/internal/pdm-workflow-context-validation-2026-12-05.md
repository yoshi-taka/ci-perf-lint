# PDM workflow ownership/effective backend — 2026-12-05

## Outcome

Fixed two reachable false recommendations in the unchanged fundmate source:

- `pdm-update` runs in `backend`, whose `pdm.toml` enables uv, but was warned
  that uv was not configured.
- Child-only workflow usage fabricated repository advice at nonexistent root
  `pyproject.toml`.

Its normal CI/scheduler deliberately set `PDM_USE_UV=false`. Those findings are
retained as **explicit disables**, not missing file settings; handoffs preserve
intentional disables and require compatibility review. Adding a file setting
cannot override that environment.

Scope is PDM only. No Hatch/Ruff/TypeScript or other CI-platform workflow
resolution changes. No upstream install, PDM command, update or migration
executed; no measured upstream CI savings claimed.

## Implementation and assumptions

- `pdm-workflow-context.ts` evaluates supported commands per job, not repository
  aggregate PDM flags. At most one finding per job, at the first supported
  disabled-backend work step.
- `workflowWorkingDirectory()` supplies step > job > workflow defaults.
  A single same-repository checkout path is mapped into the analyzed tree.
  No checkout directive retains the normal analyzed-tree assumption.
- `pdm-project-config.ts` finds the nearest owning pyproject within the
  repository. A child manifest stops ancestor project-config lookup. Without an
  ancestor manifest, local config/lock evidence is required for cwd fallback.
- A per-rule reader caches snapshot reads. Directory/config links, legacy
  `.pdm.toml`, detected invalid/unsupported static metadata and paths outside
  the repository stay unclassified.
- `readPythonProjectMetadata(text, true)` opts into a real root `use_uv` boolean
  field. Strings/comments/multiline examples/nested build metadata cannot supply
  that setting. Table/dotted/duplicate/unsupported target shapes remain unknown.
  Default pyproject/workspace interpretation is unchanged. This bounded parser
  is not a complete TOML validator; arbitrary invalid unrelated fields are not
  comprehensively diagnosed.
- Literal workflow/job/step and command-local `PDM_USE_UV` override file state.
  Supported true spellings: true/yes/1; false: false/no/0/empty, case-insensitive.
  Other/dynamic forms remain unknown; e.g. `off` is not assumed false.
- Exact local/global config writes are processed in command order and isolated
  by job. A global write cannot override explicit local file state; a local
  write cannot exempt another owner. Conditional writes remain unknown.
- Exports last only inside the run step; temporary assignments on echo do not
  affect later commands. Visible substitutions are supported only without
  cross-subshell mutations.
- Dynamic env containers, cwd/project selectors, shell cd/control flow, custom
  config/global selectors, foreign/multiple checkouts and unsupported shells
  stay unclassified rather than falling back to root. Relevant GITHUB_ENV
  writes/unsupported config mutations poison later job state conservatively.
  Arbitrary script/action effects, matrix expansion and user/global configuration
  are not generally interpreted. Known literal states assume normal clean-CI
  defaults and successful preceding unconditional config commands.
- Different same-repository checkout refs are not fetched automatically: the
  analyzed tree is assumed to represent checkout content.

Repository advice now requires local checked-in `pdm.lock` or `pdm.toml`, even
at root. Runtime-only workflow evidence does not create root-file advice.
Static repository advice remains separate from runtime enablement. The legacy
aggregate signal API is retained but is no longer a workflow backend oracle.

Existing positive repository fixture now has a real pdm.toml (`python.use_venv`)
instead of relying on build metadata plus workflow-only evidence. The migration
test explicitly asserts that workflow-only use yields one workflow warning,
not a duplicate repository configuration finding.

## Verification

Expected properties stated before formal execution: local enabled files are
respected, explicit step false wins, unrelated root/job settings do not leak,
and later settings cannot exempt earlier work. Formal scope assumes literal
owned cwd, a supported pyproject/config shape, normal clean-CI defaults, no
concurrent source edits and supported unconditional config commands.

Model: `formal/pdm-workflow-context.ts`; existing optional z3-solver 5.4.1,
Bun 1.4.5. Local/env states: absent, false, true, unknown. Further inputs:
root project enabled, other job enabled, global enable present and its
before/after ordering. Unknown file state includes valid but unsupported string
values; no finding there means unclassified, not a verified good backend.

- Positive explicit-false env with true local file: SAT.
- File overriding explicit false env / future enable exempting earlier work:
  UNSAT within the model.
- Broken borrowed/future-adoption and file-before-env models: SAT
  counterexamples (non-vacuous mutation controls).
- All 256 actual analyzer comparisons matched.
- No general proof of shell/TOML parsing, all CI executions, checkout refs or
  runtime performance follows.

Ordinary analyzer regressions first reproduced the old failure, then cover the
real-source shape, env/cwd precedence, independent jobs/projects, global/local
order, conditional writes, real evidence locations, nearest owner, standalone
assignments, printed commands, visible substitutions, dynamic contexts, checkout
mapping, external links and unknown/invalid config.

Checks:

- Related suite before final two edge cases: 298 pass across nine files.
- Final full suite: **10,366 pass, 1 skip, 0 fail across 440 files**.
- `bun run lint`, `bun run audit:static`, `bun run docs:build`: passed.
- Docs build: 327 pages / 322 rules / 5,095 internal links checked.
- One intervening full run (seed 3068912062) had a 4-second watch timeout in
  unchanged `test/site-build.test.ts`. Isolated site run: 5 pass; final full run
  without other verification commands running (seed 59908135): passed.
  Event readiness/load sensitivity is a hypothesis, not an established cause.
  No site/watch changes made. Proposed separate prevention is a watcher-ready
  synchronization/isolated check; no hook/CI infrastructure added.

## Real repositories and classification

Analyzer baseline: `96c3b2fa38ae794221e00c7c16a8ace244be794b`.
Current uncommitted source, tests, fixture, formal script and docs are preserved
as `implementation.tar.gz` in scratch below. `corpus.ts` imports baseline/current
source and calls full strict `analyzeRepository()` with `topCount:10000`.
Raw results: `<name>-baseline.json`, `<name>-current.json`.

| Repository | Pinned SHA | Expected / observed |
| --- | --- | --- |
| imoyao/fundmate | `251b55228a3b0a8d34f2dd507c0f3e5171229e27` (main) | 4→2. Baseline FP at `.github/workflows/backend-pdm-update.yml:39` disappears: cwd backend at 38/43, `backend/pdm.toml:1` enables uv. Phantom root finding disappears; root has no pyproject/config/lock. `.github/workflows/ci.yml:176-184` and `daily-snapshot.yml:125-128` retain explicit-disable findings. These accurately describe the env, but their intentional compatibility reasons mean enabling uv is **not** established safe or beneficial. |
| pdm-project/pdm | `b8e0860708e8756936ccdece77058c771ca5cc7a` | 3→2. Positive control retained at `.github/workflows/ci.yml:85` (`pdm install -v -Gtest`) plus static root pdm.lock advice. Pack job at line 111 only installs a plugin/builds a distribution, so the old generic PDM-command warning is excluded (intended TN). Benefit/compatibility still requires review in a package-manager self-test repository. |
| pdm-project/setup-pdm | `544d7237314ee09c256785bd360f6b30add38b37` | 2→2. Root manager/config evidence and actual install at `.github/workflows/ci.yml:34` remain positive configuration candidates. No child ownership conflict found; not called a cwd false-positive case. |

Fundmate's update workflow checks out dev. Independently checked immutable dev
`8a91fab3fd6d583c822328d223f4fe01d7952fac`: its backend/pdm.toml also enables uv
and its install script does not override it. Thus the observed missing-setting
claim is contradicted on both inspected trees. No upstream job execution or
success was inferred from comments/configuration alone.

PDM source reviewed at the pinned pdm revision:
`project/core.py:254-267` loads owner pdm.toml; `utils.py:94-103` walks nearest
pyproject; `project/config.py:63-68,140-144,308-327` defines boolean/env priority.
No PDM runtime dependency installation was needed.

The pinned corpus contains a real corrected negative and retained install
positives; no newly introduced FP/FN observed in reviewed cases. Unknown-context
abstentions and unreviewed wrapper/CI shapes are not counted as correct negatives.

## Performance

One warmup per variant, then seven fresh-process samples each, alternating order.
No concurrent lint/test/formal/docs commands during final measurements. Full
strict analysis via source imports; raw `perf-*.json` and generator in scratch.
RSS is the median per-process peak RSS. Target-rule output shown, not a claim
that different corpora perform identical work.

| Corpus | Baseline/current median | Baseline/current peak RSS median | PDM output |
| --- | ---: | ---: | --- |
| fundmate | 868.77 / 866.23 ms (-0.29%) | 196.70 / 204.81 MiB | 4→2 |
| setup-pdm | 78.57 / 79.06 ms (+0.62%) | 62.63 / 62.97 MiB | 2→2 |
| Synthetic 200 jobs / 200 owners | 121.37 / 163.72 ms (+34.89%) | 76.09 / 77.95 MiB | 0→0 |
| Synthetic 200 jobs / one owner | 109.32 / 111.10 ms (+1.63%) | 77.25 / 77.20 MiB | 0→0 |

The distinct-owner synthetic crosses the previous investigation threshold
(both +20% and +20 ms). The shared-owner control shows about +2 ms rather than
+42 ms, consistent with added per-owner config reads being a scaling cost;
this is not an isolated causal profile. Real fundmate RSS increased ~8.11 MiB.
No leak diagnosis, statistical equivalence, universal latency guarantee or
measured upstream migration speedup established. No parallel-read optimization
or permanent performance guard added.

Scratch:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/pdm-workflow-context.hxayTX/`.
Earlier investigation source notes/raw replay:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/workflow-cwd-audit.ShzcjP/`.
