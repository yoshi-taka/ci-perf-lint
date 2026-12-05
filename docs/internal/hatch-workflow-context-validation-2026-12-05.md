# Hatch workflow context validation — 2026-12-05

## Outcome

Workflow advice now follows the executing project and selected environment.
It no longer recommends enabling uv when the job visibly selects it through
`HATCH_ENV_TYPE_VIRTUAL_UV_PATH`, or exempts every environment merely because
another environment/project uses uv. Child-only Hatch work is detected.
Remediation uses canonical plural `envs` sections and preserves intentional pip.

Only Hatch workflow detection changed. Repository configuration advice remains
the documented project-level heuristic; runtime env does not alter checked-in
config. No upstream scripts, installs, Hatch commands or CI jobs executed.
No measured upstream CI savings or migration compatibility claimed.

## Scope and assumptions

- Literal step > job > workflow cwd, nearest pyproject/setup.py boundary, one
  same-repository checkout path. No arbitrary recursive project discovery.
  External directory/config links and unknown/foreign checkout contexts abstain.
- `hatch.toml` shallow-merges top-level Hatch fields: its `envs`, when present,
  replaces pyproject `tool.hatch.envs`; build-only standalone files preserve
  pyproject environments. Unknown/unsupported target TOML shapes abstain.
- Supported literal environment selectors, default/template inheritance,
  self-templates, detached environments, virtual type, installer and uv-path.
  Matrices, overrides, implicit test environments, custom plugins, missing/cyclic
  templates and unsupported shell/cwd/config selection remain unclassified.
- Env precedence includes workflow/job/step, inline assignments and step-local
  exports. Empty uv-path falls back to file state; nonempty selects uv.
  Visible relevant GITHUB_ENV writes introduce job-local uncertainty for later
  steps, not inferred successful execution. Step env overrides that state.
  Future writes and other jobs do not exempt earlier work.
- Only supported virtual-environment work counts; not build/publish, showing
  configuration, help, installation alone or printed examples. Literal run
  command prefixes tolerate dynamic trailing arguments, not dynamic selectors.
  At most one finding per job.
- Bounded TOML subset, not a full validator; standard clean-CI defaults and
  immutable analyzed checkout assumed. Arbitrary action/script side effects,
  user/global configuration and different checkout ref contents are not resolved.

Upstream inspected at pypa/hatch
`893fa13ccd6129550194a4964c22c1cc6b63bc0d`:
`src/hatch/env/virtual.py:87-101` (uv-path enables uv),
`src/hatch/project/config.py:734-772` (inheritance/detached),
`src/hatch/project/core.py:364-380` (project boundary),
`backend/src/hatchling/metadata/core.py:243-252` (standalone shallow merge),
`src/hatch/cli/run/__init__.py:22-24` (ENV: selector precedence).
The mutable install action was inspected separately at
`1c37a87f6963361f9d6829f5cf11ad717a0e1f87`; no claim about historical action runs.

## Real repository replay

Baseline analyzer: `a66eb97148b688b47e4c3c60fdab4288f7a8aa7b`.
Full strict analyzeRepository(), topCount 10000, unchanged cloned inputs.
Counts include both workflow and independent repository advice.

| Repository / pinned SHA | Before → after | Reviewed meaning |
| --- | --- | --- |
| skyflo-ai/skyflo `c69da08d11927d3668d2a1f905cf58ef8d02d7b8` | 0 → 1 | ci.yml:30-31 runs Hatch in engine; engine/pyproject.toml:64-71 defines pip-default env. Root-only gate formerly omitted it. New warning identifies owner engine. Separate mcp uv usage does not exempt it. |
| datalad/datalad-next `0bd61817041b4be298055fa687a0b82c8231a3ad` | 3 → 2 | test.yml:191 writes uv-path, so old test-job missing-installer advice disappears. mypy.yml:31 retains the types-env candidate; static repository advice remains separate. |
| pypa/hatch `893fa13ccd6129550194a4964c22c1cc6b63bc0d` | 0 → 1 | test.yml:87 invokes coverage; hatch.toml:22-27 makes it detached without installer. Default uv is not inherited. New warning requests compatibility review, not automatic migration. |
| mckinsey/vizro `a56f5200a39a80a40b524605d85013e815484d36` | 0 → 0 | 33 workflows; inspected vizro-core default explicitly selects uv. No cwd false-positive claim. |
| deepset-ai/haystack-core-integrations `e0c6d4b0a931194a3747c7b74ce4fb65fbcce13c` | 0 → 0 | 131 workflows; inspected brave child default explicitly selects uv. Not a claim that every unclassified command/environment is verified good. |

## Verification

Before formal execution, specified: no root/job evidence leakage, detached
environments do not inherit default uv, effective uv-path prevents redundant
advice, and future runtime writes cannot exempt earlier work.

`formal/hatch-workflow-context.ts`, existing optional z3-solver 5.4.1 / Bun 1.4.5:
four installer states (absent/pip/uv/unknown), four env states
(absent/empty/path/unknown), default uv, detached, unrelated root/job uv,
runtime write and before/after ordering. Literal owned project and selected
virtual environment assumed; one inheritance edge in the generated corpus.

- Positive detached-pip example SAT.
- Uv-path warning, inherited-uv warning and future-write exemption violations
  UNSAT in this model.
- Deliberately broken root/job borrowing, detached inheritance and future-write
  models each produce SAT counterexamples.
- All **1024 generated normal analyzer invocations** agree with model decisions.
  Not a general proof of shell/TOML parsing, all workflows or runtime savings.

Ordinary regressions cover the real shapes above, precedence/isolation,
templates, standalone merge, unknown configs/paths/selectors, symlinks and
remediation safety. Four old workflow-containing fixtures now use canonical
plural sections; a separate regression ensures legacy singular uv does not
falsely configure the actual workflow environment.

Final checks:

- `bun run test`: **10,420 pass, 1 skip, 0 fail**, 441 files; seed 1259995212.
- `bun run lint`, `bun run audit:static`, `bun run docs:build`: passed.
- Optional `bun run --cwd formal verify:hatch-workflow-context`: passed.
- During iteration a new precedence test caught substring matching HATCH_ENV
  inside the uv-path variable; exact word boundaries fixed it. Existing audit
  also caught the new optional formal script not registered in formal/package.json;
  registered consistently with existing scripts. One intervening full run exposed
  the remaining singular-section fixture, now corrected. No new CI/hook system.

## Performance

One warmup, seven fresh-process samples each, alternating baseline/current;
no simultaneous tests/lint/formal/docs work. Medians, source imports, same full
strict analyzer. RSS is per-process peak RSS median.

| Corpus | Baseline / current ms | Baseline / current MiB |
| --- | ---: | ---: |
| skyflo | 136.06 / 138.05 (+1.46%) | 78.67 / 79.20 |
| datalad-next | 111.07 / 112.34 (+1.15%) | 69.64 / 69.81 |
| haystack-core-integrations | 677.49 / 721.33 (+6.47%) | 195.59 / 189.92 |
| Synthetic 200 jobs / 200 owners | 139.81 / 167.38 (+19.72%) | 74.00 / 73.34 |
| Synthetic 200 jobs / one owner | 112.72 / 116.63 (+3.47%) | 76.92 / 77.13 |

Both synthetic variants have explicit root/child uv and unchanged zero findings.
The old root gate avoided owner reads; the new resolver must inspect children.
Distinct-owner cost (~28ms) versus shared-owner cost (~4ms) is consistent with
per-owner lookup overhead, not an isolated causal profile. No equivalence,
universal latency guarantee or memory reduction claim.

Scratch, baseline archive, raw samples including full findings, and generators:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/hatch-context-fix.SmKLXT/`.
Investigation clones and source notes:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/hatch-workflow-audit.T2PPN4/`.
