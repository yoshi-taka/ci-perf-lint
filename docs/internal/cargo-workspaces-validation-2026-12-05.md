# Cargo workspace ownership and audit coverage — 2026-12-05

## Outcome

Cargo-shear advice now inspects root plus directly CI-referenced child projects,
groups advice by Cargo workspace, and distinguishes actual check coverage from
installation/printed names. An audit of one independent workspace does not
exempt another. Machete's recursive coverage is deliberately different from
shear's workspace coverage.

Nextest now resolves members to their real workspace root, including declared
globs and in-workspace local path dependencies. Root-package membership is
counted: an empty `[workspace]` around a root package means one member, not an
unknown heavy workspace. Member-local nextest config cannot configure siblings.

Baseline: `0783798`, the preceding nextest workflow extension, committed as
requested. This follow-up remains separate/uncommitted. No push, upstream
scripts, Cargo command, dependency installation or actual CI job executed.
No unused dependency, migration compatibility or upstream CI saving established
merely from these static recommendations.

## Design intent and boundaries

History at `cd6617a` established root-only Rust signals. Cargo-shear was added
at `234a606`; `d8b84ba` did not add workspace discovery/coverage interpretation.
Thus child discovery extends the MVP, while correcting its coarse ownership,
array-count and repository-wide checker-name assumptions.

- `cargo-project-metadata.ts` tokenizes a bounded TOML subset. Comments,
  strings/multiline examples are opaque; dotted/quoted keys, dependency tables,
  target-specific tables, inline path/workspace dependency fields and canonical
  tool metadata are interpreted. Not a complete TOML/Cargo validator.
- `cargo-projects.ts` resolves nearest manifests, bounded declared `*`/`**`
  patterns, literal excludes, root packages, explicit `package.workspace`
  pointers and transitive in-workspace local dependency paths. Inherited paths
  are based at workspace root; unused workspace path definitions alone do not
  add packages. Explicit member paths/pointers may reparent inside the analyzed
  repository, never outside it.
- Unsupported patterns/shapes, missing matched manifests, external/aliased
  directory or manifest links, conflicting membership/pointers and exceeded
  limits abstain rather than produce a partial owner. Limits include 256 KiB /
  50,000 tokens per manifest, 512-entry arrays, 2,048 packages, the shared
  20,000-directory traversal bound and 128-level ancestor searches.
- Cargo's declared members retain hidden/fixture directories, unlike broad JS
  noise suppression. Dependency/build metadata directories remain outside
  discovery. JS/Python helper defaults are unchanged.
- Per-scan manifest/workspace/owner caches are shared between signals,
  workflow rules and repository advice; clearCaches() drops this snapshot.
  Per-reader nextest configuration results are cached by workspace. Self-members
  do not require redundant directory enumeration.
- Root nextest repository advice remains root-only, now requiring a resolved
  root workspace and real expanded count. Nextest adoption still uses its
  existing config-presence/manifest-text and job-wide install/use heuristics.
  This does not establish every test uses nextest, nor resolve default-members,
  feature selection, cost or execution ordering.
- Cargo-shear root advice works without workflows; child projects require
  supported direct GitHub Actions Cargo command/cwd/manifest evidence.
  No arbitrary recursive project discovery, Cargo metadata execution, registry
  access or automatic expansion into other CI providers.
- Shear covers its resolved workspace, even from a member. Supported udeps
  workspace-wide flags also count. Machete recursively covers its literal cwd /
  literal path arguments; default bnjbvr/cargo-machete action covers checkout.
  Ambiguous options/package scope are unknown, not assumed workspace-wide.
- A package's metadata/config signal exempts only that package. Workspace
  metadata applies to its workspace. Legacy config-file presence remains an
  explicit compatibility heuristic, not proof the tools read those files.
  Workspace dependency definitions need workspace-level coverage.
- Dynamic/unbounded audit coverage withholds advice rather than alleging no
  check. Installation alone, labels, comments and output are not execution.
  Conditional checks count as visible adoption, not proof of every CI event.
- Arbitrary script/action effects, user/global Cargo config, checkout ref content
  and checker version behavior remain outside the model. Immutable analyzed
  content and normal clean-CI defaults are assumed.

References inspected:

- <https://doc.rust-lang.org/cargo/reference/workspaces.html>
- <https://nexte.st/docs/configuration/>
- <https://github.com/Boshen/cargo-shear#configuration>
- <https://github.com/bnjbvr/cargo-machete#usage>

## Real repository replay

Full strict analyzeRepository(), topCount 10000, unchanged pinned trees.
Counts below separate the two rules, not every analyzer finding.

| Repository / SHA | Nextest before → after | Cargo-shear before → after | Reviewed evidence |
| --- | ---: | ---: | --- |
| huggingface/tokenizers `e8becf21167e657c2dcd8c6335f9a52754431495` | 1 → 1 | 0 → 3 | rust.yml:47 compiles tokenizers workspace; python.yml:39 explicitly selects bindings/python/Cargo.toml; node.yml:105 runs clippy in bindings/node. Separate project advice appears at those three manifests, not a phantom root. |
| nextest-rs/nextest `5f5c1cc33e8e9ef90fe4dab38d2f4b44a0ffe2ae` | 0 → 0 | 1 → 1 | Unchanged root audit candidate retained. Direct resolver replay maps nextest-runner to root and the same nine-member workspace; root nextest config remains local adoption evidence. |
| openai/codex `77185392d7d167d9c350eba079904e13eacb0bba` | 2 → 0 | 0 → 1 | rust-ci.yml:96/107 runs shear in codex-rs, correctly leaving it without new audit advice. Independent tools/argument-comment-lint at :159-160 is not covered. Its manifest :21 is an empty workspace around one package, so old nextest candidates there and rust-ci-full.yml:92 no longer gain a heavy signal merely from unknown count. Actual test time remains unmeasured. |

Direct real-manifest resolver replay also maps codex-rs/core to codex-rs,
including automatically included local test-support packages. This is a
configuration-resolution check, not a claim that an invented member-cwd
workflow was present in the repository.

Discovery used a bounded literal GitHub code-search sample, then pinned clone
inspection. No adoption/population count inferred from search results.

## Verification

Before formal execution, specified:

1. Exclusion overrides declared/automatic membership.
2. In-workspace local path dependencies can establish membership without an
   explicit member-array entry.
3. Workspace config/check coverage cannot exempt an independent excluded
   package; package config cannot exempt siblings.

`formal/cargo-workspaces.ts`, existing optional z3-solver 5.4.1 / Bun 1.4.5.
Finite scope: workspace A with one always-declared member and one optional
declared/path-dependent/excluded package, workspace/package config bits, and
none / shear-at-member / machete-at-member / machete-at-root coverage.
No general graph, arbitrary Cargo/shell parsing or runtime proof.

- Positive independent-package advice despite ancestor config: SAT.
- Excluded-member and missing local-path-member violations: UNSAT in this model.
- Deliberately broken workspace-config leakage, package-config leakage and
  ignored-path-dependency mutants: SAT counterexamples.
- All **256 normal analyzer + resolver combinations** match the decisions.
- Existing `verify:rust-test-projects`: its 256 owner/adoption/context/selector/
  target/heaviness comparisons also passed during this change.

Normal regressions cover real Codex/tokenizers shapes, real member counts,
glob/exclude boundaries, hidden/fixture members, inherited/transitive paths,
explicit sibling workspace pointers, independent workspaces, partial recursive
coverage, action coverage, printed/install evidence, metadata locality, unknown
contexts, external links, direct API bounds and scan cache invalidation.
The direct outside-path API test is synthetic hardening; workflow selectors
already had bounds, so it is not reported as an upstream reachable escape.

Old nextest positive/negative fixtures now contain their declared package files.
The Cargo-shear workspace helper likewise creates dependency-bearing a/b crates.
This avoids vacuous positives/negatives from nonexistent member manifests.

Iteration findings:

- Reusing the shared glob matcher's trailing-slash probe let `*` match an empty
  final component, misidentifying its parent as a missing package. Normal tests
  and generated resolver comparisons caught it; Cargo-specific nonempty path
  boundaries and ordinary regressions fix it.
- Existing lint caught shadowed names and callback-written boolean refinement;
  warnings are now collected explicitly instead of dropping the runtime guard.
  No new CI/hook system was introduced.

Final checks:

- `bun run test`: **10,489 pass, 1 skip, 0 fail**, 444 files; seed 3028246811.
- `bun run lint`, `bun run audit:static`, `bun run docs:build`: passed.
- `bun run --cwd formal verify:cargo-workspaces`: passed.

## Performance

One warmup per variant, seven fresh-process samples each, alternating order.
Same full strict analyzer via source imports; no simultaneous lint/test/formal/
docs work. Medians; RSS is median per-process peak.

| Corpus | Baseline / current ms | Baseline / current MiB |
| --- | ---: | ---: |
| tokenizers, 14 workflows | 159.70 / 163.77 (+2.55%) | 82.63 / 85.33 |
| nextest, 9 workflows | 140.24 / 147.52 (+5.19%) | 69.73 / 76.02 |
| codex, 28 workflows | 595.40 / 635.47 (+6.73%) | 150.02 / 151.20 |
| Synthetic 200 jobs / distinct owners | 198.70 / 200.13 (+0.72%) | 81.58 / 84.22 |
| Synthetic 200 jobs / shared owner | 137.37 / 134.90 (-1.80%) | 81.09 / 82.73 |
| Synthetic one workspace / 200 glob members | 50.71 / 85.96 (+69.51%) | 36.67 / 40.75 |

All synthetic variants preserve zero target findings through explicit local
nextest/audit config. Earlier measurements exposed redundant repeated workspace
config reads, removed through reuse and the self-member fast path.
Distinct/shared-owner figures varied between runs; no statistical equivalence,
general speedup or universal latency guarantee is claimed.

The 200-member cold case still adds ~35 ms and crosses the +20%/+20 ms
investigation threshold. The new code reads actual member manifests instead of
counting one glob string; this is consistent with that first-read cost, not an
isolated causal profile. No parallel-I/O optimization or permanent performance
guard installed. A separate opt-in benchmark guard/optimization could be
considered with approval; this result is not described as no regression.

Scratch, baseline archive, pinned Codex clone, raw perf/full rule findings and
generators:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/cargo-workspaces.rHZCLP/`.
Other pinned clones:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/rust-project-audit.moTPjV/`.
