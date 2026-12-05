# Ruff workspace migration advice — 2026-12-05

## Outcome and scope

`prefer-ruff-format-over-black` and
`prefer-ruff-import-sorting-over-isort` repository collectors inspect root plus
declared uv workspace members. Usage/adoption is local to each project; a root,
parent or sibling Ruff signal cannot exempt a member. Removed Python-heavy
workflow gates so child-only configuration remains reachable without workflows.
At most one finding per rule/project. Discovery exclusions, managed status,
noise policy and bounds are reused, not recursively inferred from all manifests.

Root retains its existing tool signals; members reuse `collectPythonSignals()`.
Member `ruff.toml` / `.ruff.toml` presence also exempts that member. External
standalone config leaves it unclassified with telemetry, not an edit through the
link. External member evidence files cannot supply usage/adoption.

Member locations now include the actual `dev-requirements.txt` / pre-commit
evidence rather than a fabricated pyproject position. Root's existing
package.json location fallback is not borrowed by children. Signal sources are
unchanged: lockfiles/package.json alone do not establish member tool usage.

An ordinary analyzer regression reproduced a naive-extension error: isort's
standalone `profile="black"` assignment created a spurious member Black finding.
New member Black evidence blanks that assignment, preserving source offsets,
and requires an actual remaining location. Root's legacy detection is unchanged.
The regression failed before the fix, then passed. The test remains part of the
normal suite; no new CI/hook infrastructure introduced.

## Intent, assumptions and limits

Inspected original collector introduction `cd6617a` and current explainers.
Both collectors have used fixed root filenames/root booleans since introduction;
the inspected history gives no explicit rationale for excluding declared members.
This is not authorization to audit arbitrary nested projects.

Existing word matching is not a full TOML, dependency or executable-command
parser. Unrelated descriptions/comments, stale dependencies and other occurrences
can still mislead it. The member isort-profile guard covers standalone quoted
assignments, not arbitrary inline/quoted-key/escaped equivalents. Root's legacy
word-matching limitations, including profile-only Black evidence and lack of
standalone Ruff-config signals, remain outside this extension.

Any recognized same-project Ruff usage still exempts both rules. This does not
establish formatter execution or enabled `I` rules, and can miss opportunities.
Standalone member Ruff config presence is a conservative exemption, not proof
of validity/adoption. Effective ancestor/user config, `extend`, `--config`,
shared dependencies and workflow cwd/command selection remain unresolved.
Root policies may genuinely cover children: findings are local evidence
candidates, not proof those jobs waste time.

Suggestions/measurement hints stay generic and retain existing aggregation
keys. Handoffs are project-specific and require actual entrypoint/cwd/file
selection, inherited/shared policy and symlink ownership review. Preserve exact
Black policy, target Python versions, preview settings and exclusions. Ruff
formatting does not sort imports: evaluate `ruff check --select I` separately,
preserving isort profiles/sections, source classification, alias/comment behavior
and import-order side effects. Do not remove root/sibling dependencies solely
because a local finding exists.

## Verification

Stated properties before solver execution: selected member evidence survives
unrelated root/sibling Ruff; exclusion and local Ruff prevent emission. Assume
managed projects, supported literal config shapes, readable repository-owned
files and no concurrent source mutation. A separate boolean represents
standalone local Ruff config.

- Model: `formal/ruff-workspaces.ts`, optional `z3-solver` 5.4.1, Bun 1.4.5.
- Positive with root/sibling Ruff: SAT.
- Finding outside local eligibility: UNSAT.
- Borrowed-adoption, ignored-exclusion and profile-as-Black mutants: SAT
  counterexamples (non-vacuous broken-model controls).
- All 256 input combinations / 512 actual analyzer decisions matched.
  Inputs: declaration, exclusion, local Black/isort, local Ruff, root Ruff,
  sibling Ruff, standalone local Ruff config. isort uses `profile="black"` even
  when Black is absent, connecting the new profile regression to implementation.
- This finite model does not prove parsing, symlink resolution, arbitrary
  workspace semantics, real adoption or runtime speedups.
- Related suite: 70 pass across four files.
- Full suite: 10,325 pass, 1 skip, 0 fail across 438 files.
- `bun run lint`, `bun run audit:static`: passed.

Ordinary regressions cover child-only/no-workflow detection, root/sibling
isolation, same-project Ruff exemptions including lint-only evidence, member
standalone configs, external links, exclusions/managed status, unknown discovery
patterns, real locations, package/lock-only non-evidence, workflow non-inheritance,
stable grouping and remediation constraints.

No upstream tool/dependency installation or formatter/import rewrite performed.
No upstream scripts, `tsc`, Black, isort or Ruff commands executed. Remediation
safety was reviewed against official docs and source policies, not applied
upstream or benchmarked as a CI migration.

## Pinned real repositories

Baseline analyzer `1e6f126`; current source snapshot `implementation.tar.gz` in
scratch below includes changed/new source, registries, tests, formal package/script
and rule docs. `sample.ts` imports source and calls full strict
`analyzeRepository()` with `topCount:10000`; `corpus.ts` compares fresh processes
on unchanged corpora. Raw reports `<name>-baseline.json` / `<name>-current.json`.

Independent inventory uses Bun's native TOML parser plus source-line inspection
for every selected project, including candidates that do not emit. Existing
clones of Pydantic AI/Logfire remain pinned, not silently refreshed.

| Repository | SHA | Expected / observed repository-level findings; classification |
| --- | --- | --- |
| django/django | `6627fe5101667a292bc47f62f37edc49eb593207` | 2 / 2, unchanged from baseline: TP **configuration candidates**. `pyproject.toml:58,62` configures Black/isort; `tox.ini:54-59,93-98` executes checks; `.pre-commit-config.yaml:2-18` enables actual hooks. No visible root Ruff. Preserve intentional style and `blacken-docs`; compatibility and CI benefit remain unmeasured. Two existing workflow-level findings also remain unchanged and are not newly validated here. |
| pydantic/pydantic-ai | `170682c5e9efbdf6a46f07b117cefd8dd04463ca` | 0 / 0, unchanged: TN for root plus eight members. Root Ruff at `pyproject.toml:314,335,401,430,471`; members lack Black/isort evidence, `examples/pyproject.toml:91` has local Ruff. No new inherited-use candidates. |
| pydantic/logfire | `d0959424f0fb973f450843081694d004add329b0` | 0 / 0, unchanged: TN for root plus three members. Root Ruff at `pyproject.toml:75,189,194,203,231`; root pre-commit runs Ruff; member signal files have no Black/isort evidence. |

No new FP/FN was observed in these inspected shapes. **Gap:** no unchanged real
uv-workspace member positive was found; member positives come from ordinary
synthetic regressions and model comparisons. Therefore this is not complete
real-repository validation of new positive member behavior. The broad local Ruff
exemption and unresolved inherited policy remain known FN/FP risks outside the
reviewed shapes.

## Performance

Baseline/current source imports. One warmup per variant, then seven fresh-process
samples each in alternating order; no concurrent lint/test/formal jobs during
final sampling. Full strict analysis, not isolated traversal. Raw `perf-*.json`,
scripts and generator are in scratch. RSS is the median of per-process peak RSS.

| Corpus | Baseline/current median | Baseline/current median peak RSS | Target output |
| --- | ---: | ---: | --- |
| Pydantic AI | 1681.73 / 1695.16 ms (+0.80%) | 470.27 / 446.41 MiB | 0→0 |
| Logfire | 157.93 / 158.52 ms (+0.37%) | 84.09 / 87.86 MiB | 0→0 |
| Synthetic 200 unadopted members | 81.24 / 114.90 ms (+41.43%) | 41.69 / 48.89 MiB | 0→400 |
| Synthetic 200 adopted members | 82.94 / 97.90 ms (+18.03%) | 41.81 / 48.23 MiB | 0→0 |

The unadopted synthetic crosses the previous investigation threshold (both +20%
and +20 ms). The adopted same-output control shows about +15 ms of added checks;
the 400-diagnostic case adds about +34 ms and is not an equal-output traversal
benchmark. No causal profile, leak diagnosis, statistical equivalence or general
speed guarantee established. No new optimization/CI performance guard added.

Scratch:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/ruff-workspaces.1Pm6UF/`.

References:

- https://docs.astral.sh/ruff/formatter/
- https://docs.astral.sh/ruff/formatter/black/
- https://docs.astral.sh/ruff/faq/#how-does-ruffs-import-sorting-compare-to-isort
