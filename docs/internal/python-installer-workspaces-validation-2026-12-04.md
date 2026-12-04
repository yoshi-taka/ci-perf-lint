# Hatch/PDM workspace advice — 2026-12-04

## Outcome

`hatch-without-uv-installer` and `pdm-without-use-uv` repository collectors now
evaluate root plus declared uv workspace members, without borrowing root/sibling
adoption. Python-heavy workflow gates no longer hide child-only configuration.
No arbitrary nested project enumeration, new dependencies or CI jobs.

Hatch repository candidates require environment configuration, not only
Hatchling build/version/metadata hooks. This also removes a reproduced
build-only root false positive in Pydantic AI. Canonical standalone
`[envs.default]` is recognized. Advice points to the official
`[tool.hatch.envs.default]` / `[envs.default]`, preserving intentional pip
environments and requiring compatibility review.

PDM members require local `pdm.lock` or `pdm.toml`; build metadata alone does
not qualify. Only their own `pdm.toml` root `use_uv=true` exempts them.
Root's existing workflow-derived PDM signals remain unchanged; no root workflow
signals are passed to members. Workflow cwd/environment/config resolution is
outside this extension.

## Historical intent and limits

Inspected introduction `cd6617a`, subsequent module history, `0ef5bef`,
`3b3ce20`, current explainers and official configuration documentation. The
original collectors scan fixed root files and root booleans. The inspected
history contains no explicit design rationale excluding declared child projects;
this does not justify recursively auditing every nested project.

Discovery reuses `pythonProjectDirectories()` and its existing exclusion,
managed-status, static-metadata and bounded traversal policies. Each collector
emits at most one finding per project. Empty local `pdm.toml` counts as presence.
Lock-only PDM findings now point to the actual lockfile instead of a fabricated
pyproject location.

External member lockfiles cannot establish usage. An external member
`hatch.toml`/`pdm.toml` override leaves the affected project unclassified, with
analysis telemetry, rather than recommending a write through the link. Existing
root symlink behavior is retained. Internal shared/symlinked configs require
ownership review before edits; no physical-identity deduplication is claimed.

Underlying tool-config detection is the existing text heuristic, not a full
TOML parser. Comments, multiline examples, malformed/duplicate fields, custom
config paths, exact Hatch file precedence, per-environment inheritance/overrides,
global/user config and environment-variable overrides are not generally
resolved. A recognized uv installer anywhere in the same Hatch project currently
exempts that project, not proof all environments use it. Legacy singular
`[tool.hatch.env]`/`[env]` input remains recognized but is not recommended.
Workflow rule decision code is unchanged; its legacy remediation text is not
rewritten here. Repository suggestion wording now differs from workflow wording
and can therefore aggregate separately under the existing reporter key.

## Expected properties and finite verification

Properties: a declared, non-excluded, managed project with relevant local usage
and no local uv adoption remains visible regardless of root/sibling adoption;
build-only metadata does not establish Hatch environment usage. Assume safe,
readable local config and the supported literal shapes used by the model.
Discovery parsing, managed=false and filesystem behavior have ordinary regressions,
not a general solver proof.

Z3 uses booleans for declaration, exclusion, local usage/adoption and unrelated
adoption; an independent build-metadata boolean provides a broken-model control.
The real-analyzer comparison enumerates eight booleans: declared, excluded,
Hatch usage/adoption, PDM usage/adoption, root adoption and sibling adoption.
All generated projects are managed; Hatch build metadata is present even when
environment usage is absent.

- Positive with root/sibling adoption: SAT.
- Finding outside local eligibility: UNSAT.
- Borrowed-adoption, ignored-exclusion and build-only-usage mutants: SAT
  counterexamples, verifying checks can fail.
- 256 generated repositories / 512 actual collector decisions matched.
- Model script: `formal/python-installer-workspaces.ts`.
- Bun 1.4.5; existing optional `z3-solver` package 5.4.1.
- No unrestricted correctness/runtime-performance claim follows from these results.

Regression tests exercise root/sibling isolation, workflow-adoption isolation,
build-only root/member exclusions, canonical standalone Hatch config, PDM config
placement, empty config, exclusions, unmanaged/undeclared children, external
links, safe handoff and stable generic suggestion grouping.

Final checks:

- Related tests: 121 pass across five files.
- Full suite: 10,307 pass, 1 skip, 0 fail across 437 files.
- `bun run lint`, `bun run audit:static`: passed.
- Initial lint caught tuple-array sorting without a comparator; assertions now
  compare sorted scalar keys. Existing lint guard caught it; no new hook/CI
  infrastructure introduced.
- No upstream dependency installs, project scripts, PDM/Hatch commands or `tsc`
  executed. Remediation was reviewed against docs, not applied upstream.

## Pinned real repositories

Baseline analyzer: `537dcef`. Current uncommitted implementation:
`implementation.tar.gz` in the scratch directory below contains all edited/new
source, formal, tests and rule docs. `sample.ts` invokes full strict
`analyzeRepository()` with `topCount: 10000`; `corpus.ts` compares source imports
in fresh Bun processes. Raw reports: `<name>-baseline.json` and
`<name>-current.json`.

| Repository | SHA | Repository-level result and classification |
| --- | --- | --- |
| pypa/hatch | `893fa13ccd6129550194a4964c22c1cc6b63bc0d` | Hatch 0→0: TN, own `hatch.toml:5-6` selects uv; PDM absent (TN). Native Hatch workspaces are not uv workspace declarations, so `backend/` is intentionally not newly enumerated. |
| pdm-project/pdm | `b8e0860708e8756936ccdece77058c771ca5cc7a` | PDM 1→1: TP **configuration candidate**, own `pdm.lock` and actual `pdm install -v -Gtest` at `.github/workflows/ci.yml:85-88`, no local uv config. Location improves to `pdm.lock:1`. CI installs uv at lines 71-74, but backend compatibility and avoidable work remain unresolved; do not change package-manager self-tests mechanically. Hatch absent (TN). Two existing workflow findings unchanged and not newly classified here. |
| pydantic/pydantic-ai | `170682c5e9efbdf6a46f07b117cefd8dd04463ca` | Hatch root 1→0: baseline FP reproduced; now TN. `pyproject.toml:5,50,325,329` describe build/version metadata, not Hatch env management. All eight declared members have build/version metadata but no Hatch env config or PDM manager config/lockfiles (TN), independently inventoried. |
| pydantic/logfire | `d0959424f0fb973f450843081694d004add329b0` | Both rules 0→0 (TN), root plus three uv members. Declaration at root `pyproject.toml:185-186`; member Hatch sections are build metadata (`logfire:100`, `logfire-api:28`, `logfire-sdk:111+`), not environment management. |

All selected project configs were inventoried independently with Bun's native
TOML parser, not merely inferred from analyzer output. Checked eligible-looking
build-only/non-emitting members for false negatives: exclusion is intentional
under the environment-management property. No new FP/FN was observed in these
selected shapes. Existing text-heuristic limitations remain unobserved/unresolved
outside the reviewed cases.

**Gap:** no unchanged real uv-workspace member with actionable Hatch/PDM
non-adoption was found in these corpora. Member positives are synthetic
regressions/model comparisons, not real-repository positives. Do not describe
this as full real-repository validation of all new member behavior or a measured
upstream CI improvement.

## Performance

One warmup per variant, then seven fresh-process samples each, alternating order.
No concurrent lint/test/formal jobs during final sampling. Full strict analysis
of unchanged source corpora; raw `perf-*.json`, scripts and synthetic generator
are in scratch. RSS is per-process max RSS, median across samples.

| Corpus | Baseline/current median | Baseline/current median peak RSS | Target output |
| --- | ---: | ---: | --- |
| Pydantic AI | 1682.95 / 1685.89 ms (+0.17%) | 476.59 / 467.02 MiB | 1→0 |
| Logfire | 154.23 / 154.60 ms (+0.24%) | 86.98 / 87.98 MiB | 0→0 |
| Synthetic 200 members, unadopted | 74.86 / 127.62 ms (+70.46%) | 38.73 / 45.83 MiB | 0→400 |
| Synthetic 200 members, adopted | 75.54 / 104.71 ms (+38.62%) | 39.02 / 42.80 MiB | 0→0 |

The new traversal does have measurable scaling cost: about +29 ms on the
same-output 200-member adopted control. The unadopted case adds 400 diagnostics
and about +53 ms; it is not an equal-output traversal benchmark. The synthetic
cases cross the prior investigation threshold (both +20% and +20 ms), so the
adopted control was added rather than attributing all cost to report generation.
This bounds observed added-check overhead in this corpus, not a causal profile,
leak diagnosis, equivalence test or general latency guarantee. No optimization
or permanent performance guard was added.

Scratch:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/hatch-pdm-workspaces.5Z2Tcm/`.

References:

- https://hatch.pypa.io/latest/how-to/environment/select-installer/
- https://pdm-project.org/en/latest/usage/uv/
