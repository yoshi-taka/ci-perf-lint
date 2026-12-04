# Python version workspace validation — 2026-12-03

## Outcome and scope

`prefer-python-3-11` now inspects root plus declared uv workspace members,
independently. Child-only evidence no longer depends on a root/workflow Python
heavy gate. There is at most one repository finding per project.

No package support floor should be raised solely for performance. Diagnostics
describe local configuration, not an inferred CI runtime. Root/parent/sibling
version requests are not inherited. Workflow cwd/version resolution, uv's
workspace-wide constraint intersection, Hatch/PDM/Ruff collectors, arbitrary
nested Python projects, Poetry/PDM monorepo conventions and Rust are outside scope.

History: inspected `c485991` (original Python 3.11 rule), subsequent history and
current docs. Original implementation used fixed root filenames and the first
occurrence. The inspected change describes repository declarations but supplies
no explicit rationale for excluding declared child projects. This is an
implementation scope limit, not evidence that all nested projects should count.

## Discovery and interpretation

- Root `[tool.uv.workspace]` literal members/exclude arrays; bounded existing
  workspace glob matcher. Root first, then sorted members.
- A static member project name and managed status are required.
- Unknown exclusions/targeted metadata retain root; unsupported positive patterns
  are skipped with warnings. Directory count 20,000, member count 2,048, pattern
  expansions 512; TOML input 256 KiB and 50,000 tokens.
- TOML subset tokenization distinguishes strings, comments, dotted/quoted keys,
  multiline descriptions and nested general values. It is not a full TOML
  validator/parser. Inline uv tables and unsupported targeted string encodings
  remain unknown. No project Python or config code is executed.
- Shared directory traversal preserves JS discovery defaults. Python additionally
  excludes virtualenv/cache directories even through explicit roots.
- Member manifests/configs cannot resolve outside the repository. Existing root
  config link behavior is preserved. Repository-internal symlink aliases are not
  globally deduplicated by physical identity.
- A single Python/CPython request is accepted in version files; unknown/PyPy/multiple
  requests are not reduced to an arbitrary first version. Floor-only Python
  requirements remain unflagged.
- Python discovery/version warnings have a dedicated scan-context sink, copied
  only after the collector completes. The general context warning sink is
  intentionally not copied wholesale because background prewarming can write it.

## Checks

Properties stated before formal execution: declared, non-excluded, managed
members with local old-version evidence are reported; root/sibling evidence
neither creates nor suppresses their finding. Model inputs are six booleans:
declaration, exclusion, managed status, local/root/sibling old-version evidence.
Exact old `==3.10.*` versus modern `>=3.12` requirements only.

- Z3: child-only positive SAT; emission outside local eligibility UNSAT.
- Intentionally broken borrowed-version and ignored-exclusion models: SAT
  counterexamples, so the checks are not vacuous.
- All 64 combinations compared against `analyzeRepository()`, matched.
- The model does not prove TOML/glob parsing, symlink behavior, ranges in general,
  runtime selection or all Python workspace semantics.
- Focused regressions cover child-only/root-only/sibling independence, exclusions,
  malformed/unsupported metadata, descriptions/comments, modern support floors,
  external links, managed=false, noise directories and cache invalidation.
- Related suite: 110 pass.
- Full suite: 10,191 pass, 1 skip, 0 fail across 432 files.
- `bun run lint`, `bun run audit:static`, `git diff --check`: passed.
- An early warning assertion failed because the shared scan-context warning sink
  is intentionally excluded from reports. Dedicated completed Python telemetry
  fixed the reachable regression. No CI/hook infrastructure was added.
- Optional independent Python `tomllib` inventory could not run on the system
  Python (module unavailable). Used Bun's independent `Bun.TOML.parse` instead,
  for inventory only; production remains Node-compatible.

Run the optional model with `bun formal/python-workspaces.ts`, using the existing
optional formal dependencies. `CI_PERF_FORMAL_TMPDIR` can select a scratch root.
No new production dependencies, system installations or CI jobs.

## Real repositories

Fresh shallow clones, upstream files unchanged, no dependency installs or
upstream scripts executed. Independent Bun TOML inventory matched discovered
directories and inspected every selected project's Python declarations.

| Repository | SHA | Selected projects | Expected / actual repository findings |
| --- | --- | ---: | --- |
| pydantic/pydantic-ai | `170682c5e9efbdf6a46f07b117cefd8dd04463ca` | root + 8 members | 0 / 0 |
| pydantic/logfire | `d0959424f0fb973f450843081694d004add329b0` | root + 3 members | 0 / 0 |

Every selected manifest required `>=3.11`; no selected version files, setup.cfg
or tox.ini supplied old-version evidence. These are real negative corpora, not
evidence of a reachable positive in those upstream snapshots. Positive behavior
is covered by ordinary analyzer tests and generated model comparisons.

## Performance

Baseline `19ca17c`, current working source. Fresh Bun process per sample, source
imports, one warmup per variant then seven samples each, alternating order.
Full strict repository analysis, not isolated discovery timing. Final samples
were run without concurrent lint/test/formal jobs. Initial overlapping samples
were discarded.

| Corpus | Baseline median | Current median | Baseline/current peak RSS median |
| --- | ---: | ---: | ---: |
| Pydantic AI | 1,681.60 ms | 1,682.31 ms (+0.04%) | 456.66 / 477.19 MiB |
| Logfire | 150.93 ms | 154.92 ms (+2.65%) | 86.88 / 86.91 MiB |

Target-rule output stayed 0→0 in both; no Python analysis warnings.
Pydantic AI RSS increased about 20.53 MiB (+4.5%). No leak cause, statistical
equivalence or universal speed guarantee established. Timing investigation
threshold used in the previous pass (both +20% and +20 ms) did not trigger.

Scratch source baseline, clones, inventory/perf scripts and raw samples:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/python-workspaces.3TbCED/`.
