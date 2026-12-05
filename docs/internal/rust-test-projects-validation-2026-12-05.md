# Rust test project validation — 2026-12-05

## Outcome and scope

The nextest workflow rule can now inspect explicitly CI-referenced standalone
child Cargo projects without a root manifest, and does not use unrelated
root/sibling file adoption to exempt them. It identifies the project in its
handoff and checks later eligible invocations, not only the first test step.

This is an extension of a documented root-only MVP, not a claim that the
original root restriction violated its specification. Historical source at
`cd6617a`, `src/repository-tooling-signals.ts:530-595`, already had the root-only
collector. Subsequent module splits preserved it. The rule docs explicitly
required a root manifest before this change.

This slice is **nextest workflow detection only**. Repository-level nextest
advice and cargo-shear collection remain root-only. Declared member ownership,
Cargo workspace glob/exclude expansion and unused-dependency advice are later
work; they are not silently approximated by recursive manifest aggregation.
No upstream dependency installation, Cargo command or CI job executed.
No measured upstream test savings or migration compatibility claimed.

## Implementation and limitations

- `collectRustSignals(context, relativeDir)` retains the existing text heuristic
  but reads files in the supplied owner directory; the default root API and
  repository collectors are unchanged.
- `rust-test-project.ts` resolves literal step > job > workflow cwd, or an
  explicit test `--manifest-path`, within a single same-repository checkout.
  It finds the nearest manifest and caches results per workflow/selector.
- A manifest with its own workspace is independent. A package with any
  ancestor Cargo manifest or visible workspace pointer remains unclassified:
  this slice does not establish member-to-workspace ownership. A standalone
  package without an ancestor Cargo manifest is supported.
- Paths/configuration links must resolve to the same repository-relative
  location. Dynamic/outside selectors, missing explicit manifests, foreign or
  multiple checkouts, shell directory changes and unsupported shells abstain.
- Explicit target/runner selectors and visible target writes to GITHUB_ENV
  abstain. Later writes do not exempt earlier work; other jobs are isolated.
  Native/cross-target equivalence is not assumed.
- Config presence and manifest nextest text remain adoption **signals**, not
  proof that all tests use nextest. Member counts remain literal array-entry
  counts, not glob expansion. This is not full TOML/Cargo metadata interpretation.
- Existing same-job installation/use exemption remains job-wide, including
  later installs; it is not an execution-order or multi-project adoption proof.
- Arbitrary action/script effects, global/user Cargo configuration, config-file
  build targets/runners and checkout-ref content are not evaluated. Standard
  clean-CI defaults and representative checked-out content are assumed.
- At most one warning per job; doctest/no-run/help filtering and migration
  advice retain the requirement to preserve doctests and intentional cargo test.

Nextest's official configuration documentation places `.config/nextest.toml`
at the Cargo workspace root:
<https://nexte.st/docs/configuration/>.
This is why unresolved member ownership cannot safely borrow a manifest's
neighboring config or unrelated repository-root flags.

## Real repository replay

Baseline analyzer: `f1b5a10`, after the Hatch commit.
Unmodified cloned trees, full strict analyzeRepository(), topCount 10000.
Target-rule counts below include its independent repository diagnostics.

| Repository / pinned SHA | Before → after | Reviewed interpretation |
| --- | --- | --- |
| huggingface/tokenizers `e8becf21167e657c2dcd8c6335f9a52754431495` | 0 → 1 | No root Cargo.toml. rust.yml job build_and_test defaults to tokenizers; its line 102 step executes workspace lib tests and separate doctests. tokenizers/Cargo.toml defines an independent workspace. The new candidate identifies that project. Cargo-hack/Makefile wrappers are not inferred as direct cargo test commands. |
| nextest-rs/nextest `5f5c1cc33e8e9ef90fe4dab38d2f4b44a0ffe2ae` | 0 → 0 | Root .config/nextest.toml and explicit cargo nextest execution exist. ci.yml:162 only runs cargo test --doc; no new recommendation there. This does not establish every unclassified command is efficient. |

During inspection, tokenizers/bitcannon.yml:81 also became eligible via its
matrix: it tests wasm32-wasip1 using a visible wasmtime runner. Compatibility was
not established, so explicit target/runner handling was made unclassified and
the source shape became an ordinary regression. This is not a claim that
nextest cannot support cross-target runners.

## Verification

Properties stated before formal execution: file adoption is local to the
selected owner; unknown ownership/target contexts abstain. Scope assumes two
independent known workspaces, literal selectors and existing job adoption
semantics, not arbitrary Cargo workspaces or successful CI execution.

`formal/rust-test-projects.ts`, existing optional z3-solver 5.4.1 / Bun 1.4.5:
root/child adoption, selected owner, heavy flag, job adoption, known context,
cwd versus manifest selection, explicit target (256 generated combinations).

- Positive child case despite unrelated root adoption: SAT.
- Owner-adopted warning and unknown/target-context warning violations: UNSAT
  within this model.
- Broken root-only adoption and missing context/target-gate models: SAT
  counterexamples, checking the verification is non-vacuous.
- All **256 normal analyzer invocations** agree with model decisions.
  No general proof of Cargo/TOML/shell semantics or runtime savings follows.

Ordinary regressions cover the real source shapes, isolation, cwd/manifest
precedence, unknown contexts, symlinks, later eligible commands, checkout paths,
job adoption, target runners and runtime-write order/isolation.

Final checks:

- `bun run test`: **10,446 pass, 1 skip, 0 fail**, 442 files, seed 1827255925.
- `bun run lint`, `bun run audit:static`, `bun run docs:build`: passed.
- `bun run --cwd formal verify:rust-test-projects`: passed.
- No new permanent CI/hook infrastructure or runtime dependency added.

## Performance

One warmup, seven fresh-process samples per variant, alternating order,
source imports and the same full strict analyzer. No simultaneous verification.
Median elapsed and per-process peak RSS; baseline is the archived commit above.

| Corpus | Baseline / current ms | Baseline / current MiB |
| --- | ---: | ---: |
| tokenizers, 14 workflows | 159.71 / 160.94 (+0.77%) | 81.66 / 82.03 |
| nextest, 9 workflows | 141.14 / 141.51 (+0.26%) | 70.61 / 69.61 |
| Synthetic 200 jobs / distinct owners | 181.17 / 194.42 (+7.31%) | 81.52 / 81.50 |
| Synthetic 200 jobs / shared owner | 134.55 / 134.86 (+0.23%) | 81.59 / 81.73 |

Synthetic root/children all have nextest config, so both variants emit zero
target findings. Added distinct-owner lookup is consistent with the larger
increment; no isolated causal profile, statistical equivalence or universal
latency guarantee established.

Scratch, pinned clones, baseline archive, raw perf samples/full target findings
and generators:
`/private/var/folders/9x/tghbn0ts43jglw6zfp68x78r0000gn/T/opencode/rust-project-audit.moTPjV/`.
