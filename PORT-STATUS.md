# Blood port status

The Blood CLI lives in `src/` at the repository root. The former TypeScript
implementation and its tests are available at `9219b1a`. Historical entries
below use the paths that existed at the time of the migration.

## Verification scope (Blood 0.0.26)

### Tool detection and diagnostic accuracy

Tool detection uses literal searches and shares ASCII folding across
case-insensitive checks. For the timing comparison only this change was
applied to a copy of the post-audit tree. Both binaries used Blood 0.0.26
`build --release --lto full --strip-blame` on macOS 27.3.1 (Apple M1).
Median CLI wall time in ms, one warm-up per binary then nine alternating
pairs, `.` `--format json --mode exploratory`, using the archives in
[`projects.txt`](scripts/parity/projects.txt):

| Repository | Before | After |
|---|---:|---:|
| anomalyco/blood | 1382.2 | 1293.8 |
| buildkite/agent | 67.6 | 65.7 |
| psf/requests | 36.4 | 34.5 |
| vitejs/vite-plugin-react | 180.6 | 182.0 |
| yoshi-taka/fast-cache-action | 284.3 | 276.2 |

All 25 projects matched in both modes on JSON (excluding scan time and
warning order), stderr and exit status. These local timings do not predict
hosted runner performance. Separate accuracy fixes exclude private JS/TS
`#import()` calls from dynamic imports and ignore disabled Fast Cache Action
steps when deciding whether a job already migrated.

### Migration checks

[BLOOD-PORT-AUDIT.md](BLOOD-PORT-AUDIT.md) records the follow-up comparison
against temporary repositories created by the old tests. The fixed fixtures
below missed differences in rule activation, source analysis, YAML inheritance,
package versions, file ownership and CLI error handling. Compare diagnostic
multiplicity, exit codes and full reports separately.

The [CLI differential suites](scripts/parity/README.md) replay positive
and negative examples for 358 shared rules and simulate GitHub activity
for `prefer-inner-loop-checks`. They run outside the shipped CLI and use
the old TypeScript checkout for its parser dependencies and byte mutator.
The OSS comparison pins 25 public source archives. For that comparison,
start a fresh TypeScript process per invocation: reusing a previously
expanded composite action can change later strict-mode results.

At `6ffb484`, all 6,535 captured invocations matched the TypeScript CLI on
shared rule counts and exit codes. A second review added 1,976 workflow
sources, 185 test repositories and 241 repositories with an unrelated CI
job. These revealed 12 inputs with different shared rule counts, including
five with different exit codes. Several collectors ran even when the report
recorded that their gates had skipped them. The dispatcher and the warning
report now use the same gate results.

After the second round of fixes, all 2,402 additional exploratory inputs
matched on shared findings, warning multisets, stderr and exit codes.
Regression tests also cover the output of `--fix` on BOM-prefixed files,
write permission errors, and Gradle commands expanded from CircleCI jobs.

The final 19,605 replays (6,535 inputs in the original, strict and exploratory
modes) matched on shared rule counts, exit codes and stderr. Excluding two
Blood-only reports per mode, the remaining differences were directory order
in eight messages and warning order in 12 original-mode reports or 11 per
forced mode. All 1,967 Blood tests passed on rerun after a timeout during
concurrent CLI comparisons. Check and lint passed.

## Verification snapshot (2026-12-29, Blood 0.0.25)

- Closed workspace parity gaps:
  - Full TypeScript-compatible workspace manifest discovery in
    `RepositoryScanContext` (package.json arrays/objects, `pnpm-workspace.yaml`,
    brace alternatives, `*`/`**`, exclusions, directory-only exclusions,
    broad-ignore traversal, symlinks/outside-repo checks, warnings, caching).
  - Workspace-aware ESLint concurrency, oxlint type-check/TSRS, Vitest/TypeScript
    milestones, Node-run compatibility, Jest/TypeScript signals, source-package
    references, and shared package.json member locations.
  - Full static Python metadata parser (multiline arrays, quoted/dotted keys,
    escapes, Hatch/PDM settings, managed/project/requires-python) plus Python
    workspace discovery and scoped Ruff/Black/isort, Python version,
    Hatch/PDM, and PDM workflow adoption signals.
- Aligned CLI/output edge behavior: strict JSON package parsing and warnings,
  parse-error warning detail/caret, YAML duplicate-key errors and parser limits,
  JSON findings-only/full trailing newlines and property order, `--top` JS number
  semantics, actual-cwd target paths, timing output labels/presence, workspace
  warning merge order, and repository-only scope filtering.
- Differential verification (Blood 0.0.25 vs TS `9219b1a`):
  - 636/636 fixtures exact normalized full JSON reports in strict,
    exploratory, workflow-only, repository-only, shared-diagnostics,
    private/public visibility, findings-only, top-1 and show-all variants.
  - 3,816/3,816 text/markdown/handoff format runs exact; 734/734 direct
    workflow/config target + show-workflows runs exact; all workspace
    scenarios (ESLint/oxlint/Vitest/Python/Ruff/Hatch/PDM/symlink/reporter-135)
    exact; 77/77 CLI arg/option/error cases and 4,452/4,452
    scope/exit-code checks match (normalized for the three Blood-only rules;
    expected `--version` string difference 1.8.0 vs 1.7.0).
  - `parity.ts --cli --golden`: 732 matched, 1 mismatched (`--version`
    1.7.0 vs 1.8.0), 0 errors.
  - `blood test`: 1755 passed / 0 failed (including new Python metadata tests);
    `scripts/check-blood.sh all`: check ok + 0 lint findings; site build
    (367 pages, 362 rules, 5731 links) + 18 site tests pass.
- Deliberate internal differences: `CI_PERF_LINT_TIMINGS` exposes the key
  labels/presence (`analyzeRepository`, `show-workflows`, `runCli`) but not every
  TS internal phase line; `CI_PERF_LINT_DUMP_STATE` keeps the protocol-compatible
  state line with reduced internal dump detail. TS's crash on an invalid
  workspaces object whose `packages` is a string is handled as empty instead of
  reproducing a collector-error.

## Verification snapshot (2026-12-29)

- Ported the full CLI report pipeline: finding aggregation and cross-workflow
  grouping, AI handoff generation, complete sanitized JSON report schema,
  remediation stability checks, propagation clusters, shared diagnostics,
  measure-completeness/abstention tracking, analysis warnings, workflow
  summaries, and ISO scan timestamps. Added end-to-end report pipeline tests
  covering aggregation, full JSON, warnings, workspaces, GitLab includes, and
  composite-action edit origins.
- Restored CLI target resolution and nested-workspace analysis: direct workflow
  directories/files, `.github`/`.depot`/`.avrea` roots, `.gitlab-ci.yml` files,
  Buildkite directories/files with pipeline filtering, CircleCI configs, and
  workspace parents that analyze child repositories with prefixed paths/edits.
- Ported GitLab CI local include discovery and include-context preparation
  (local/root-relative includes, cycles, traversal/symlink safety, conditional
  or external include warnings, duplicate/extends job filtering).
- Closed rule evidence gaps: `.cargo/config(.toml)` frontend-parallelism
  evidence for nightly Rust, Makefile recipe chains, Yarn/`.yarnrc.yml` and
  pnpm/`.npmrc` flows, Gradle build-cache scan context, and stacked-diff
  enrichment for ungated heavy jobs. Preload `.yarnrc.yml` and
  `.cargo/config(.toml)` with repository scan text.
- Restored composite-action suggested edit origins so `--fix`/`--diff` target
  the action file and offsets, and matched GitLab fingerprint hashing to the
  TS NUL-joined SHA-256 formula.
- Verification: `blood check --all-errors` ok; `blood lint` 0 findings;
  `blood test` 1749 passed / 0 failed; site build (367 pages, 362 rules,
  5731 links) and site tests (18 passed) ok; release binary smoke checks
  for report JSON, workspace analysis, GitLab includes, colors/OSC8,
  `NO_COLOR`, fix/diff, parser warnings, and debug state.
- Historical snapshots below are retained as history; where they mention
  deferred report-pipeline or rule branches, this snapshot supersedes them.

## Verification snapshot (2026-12-28)

- Closed remaining parity gaps: full Vue/Svelte/Astro SFC extraction/template
  expressions/shared-scope snapshots, tsconfig/jsconfig/workspace package
  resolution, CircleCI Docker evidence and config continuation discovery,
  pnpm lockfile scan caching plus peer constraints and TypeScript compatibility
  matrix, TS rule-regression ports (matrix expansion/artifact gates, shell cwd
  scoping, RunsOn bracket/single-leg/runtime labels, Jest 30 command/script
  chains, pnpm v13 specifier entries), source-audit warnings/dynamic messages/
  JSX shadowing/template-interpolation snapshots, and external snapshot syntax
  validation.
- Second review pass: fixed comment-stripper loops and UTF-8 byte slicing,
  lazy source-text loading with workflow-only source-read avoidance, removed
  per-workflow full scan clones, indexed source-audit path resolution,
  parent-indent YAML flow closers, SHA-pinned `uses:` version comments,
  CI-targeted Dockerfile/stage selection, per-Dockerfile consecutive RUN,
  `apt update && apt install` install-side checks, workspace direct-import
  dependencies, step-name tool parsing, `npm run --flag`, workspace TS
  versions, Babel safe plugin prefixes, multiline ESLint prettier configs,
  make `$`, pushd/working-directory scoping, pnpm step ids, and Cargo member
  globs.
- Third review pass: source-audit file path `Set` is built once per scan and
  passed into parsing by borrow (public Vec API retained); resolver `sources`
  clones removed from per-import loops across relative, tsconfig and package
  resolution; quadratic per-token copies removed from snapshot analysis with
  ASI declaration boundaries; JSX lexer handles nested/braced/template JSX with
  expression-state regex tracking; `.js`/`.ts` JSX is rejected/skipped like oxc
  while `.jsx`/`.tsx` still parse; shared lazy file-read cache added across
  collectors; Cargo `[[bench]]`/`[[bin]]` member parsing, structural mavenLocal
  content-filter detection and gradle gating fixed; Gradle comment stripping
  preserves lines and quoted comment markers; Blood-only rules excluded from
  parity comparisons.
- Fourth review pass: memoized cargo-shear candidate/workspace scans
  (synthetic 2146ms -> 194ms, ~11x), removed hot scan-context clones and
  memoized dependency/manifest/lock lookup paths, borrowed text-cache views
  without insert/hit copies, and reduced inventory work to one sorted
  filesystem walk plus tracked-only git ls-files for large-file checks
  (synthetic mono repo 1677ms -> 724ms in branch measurements). Gradle comment
  stripping now preserves line numbers and quoted markers.
- Verification (fourth pass): `blood check` ok; `blood test` 1651 passed /
  0 failed; `blood build --release` ok; parity `--cli` 729 matched /
  0 mismatched / 0 errors (696 targets); corpus 13 matched / 0 mismatched;
  `bun run lint`, `bun run audit:static` pass. CI release builds now pass
  `--lto full`, and the `blood-profile` job compares base vs head profiles
  across pinned public corpora (`moment2`, `fast-cache-action`,
  `actions-performance-lint` tag v1.7.0); local `--lto full` output matched
  corpus.
- Earlier third-pass verification: `blood check` ok; `blood test` 1643 passed /
  0 failed; `blood build --release` ok. Synthetic repo (1400 source files,
  ~28k imports, 12 wildcard barrels, 24 workspace packages): median release
  wall time 1323ms -> 250ms (5.3x; 5 interleaved runs) with byte-identical
  findings JSON (12 findings); synthetic 54k-token snapshot file 5231.8ms ->
  37.8ms (~138x) with identical findings. Minimal TS parity reproduction: old
  Blood dropped `icon={<X />}` TSX (now matches TS findings); `.js` JSX is
  skipped like oxc while `.jsx` still reports imports. Final parity: `--cli`
  729 matched / 0 mismatched / 0 errors (696 targets); corpus 13 matched /
  0 mismatched; `bun run lint`, `bun run audit:static` and TS full tests pass.

## Ported

- Foundation: `severity`, `types`, `diagnostic_source`, `reification`,
  `set_algebra`, `location_summary`, `rule_id`, `yaml_doc` over vendored
  `src/vendor_yaml/` (source spans, doc traversal, leaf/field value access).
- Model: `workflow`, `ci_types`.
- Analysis and shared rule infrastructure: `predicate`, `implication`,
  `rule_engine` (including `skipIf`, `requiredFeatures`, `maxFindings` gates
  in workflow evaluation), `workflow_analysis` (job/workflow/trigger facts,
  cached step/job/workflow facts, release-like job propagation), `workflow_jobs`,
  `trigger_facts`, `workflow_triggers`, command/shell parsers,
  `shell_execution_text`, `shell_invocations`, `command_patterns`,
  `buildkite_command_wrappers`, `go_test_commands`, `go_build_commands`,
  `job_step_analysis`, `make_build_commands`, `eslint_concurrency`,
  `version_specs`, `tool_command_evidence`, `repository_command_evidence`,
  `tooling_command_evidence`, `step_facts`, `step_disabled_decision`,
  `workflow_env`, `workflow_command_context`, `workflow_jobs`,
  `workflow_caches`, `workflow_path_prefixes`, `workflow_semantics`,
  `workflow_setup_actions`, `runner_execution_context`, `runs_on_facts`,
  `docker_image_runs`, `docker_build_commands`, `docker_load_decision`,
  `docker_gha_cache`, `depot_*`, `blacksmith_*`, `reusable_workflows` graph +
  validation/workload helpers, and the remaining shared command/evidenced
  modules listed by their files under `src/rules/shared/`.
- Repository signals/scanning: `repository_signals` (`RepositorySignals`,
  `DockerSignals`) + `RuleContext` fields; synchronous `RepositoryScanContext`,
  repository signal collectors, source audit, and CLI wiring are ported (see
  repository scan/signals foundation below). Source audit now uses a token
  lexer + module declaration parser, scope-aware inline snapshot analyzer,
  full Vue/Svelte/Astro script/template/shared-scope extraction, tsconfig/
  jsconfig/workspace package resolution, JSX prop facts, warning emission and
  strict external snapshots; architecture-specific residuals are listed in
  `docs/internal/source-audit-port-gap-2026-12-27.md`.
- Rules registered in `rules/registry.blood`: **241** rules id list
  (including Blood-only `prefer-reftable-checkout-for-many-refs` and
  `prefer-submodule-filter-propagation`);
  `rule_meta_for` and `evaluate_workflow_rule` cover all of them. Recent
  additions: `prefer-parallel-checkout-for-large-checkout`,
  `prefer-parallel-submodule-fetch`, `prefer-fast-cache-action`,
  `prefer-linux-cross-compile-for-apple-build`,
  `prefer-eslint-concurrency`, `prefer-oxlint-over-eslint`,
  `prefer-nextjs-{12,13,14,16}-minor-performance-milestone`,
  `prefer-storybook-{6,7}-minor-performance-milestone`,
  `deep-checkout-without-need`, `go-test-repeats-vet-after-go-vet`,
  `go-build-before-race-test`, `go-test-broad-package-serial-p-one`,
  `go-test-install-flag-removed`, `missing-make-j-flag`,
  `missing-dependency-cache` (GHA path), `ungated-heavy-job`,
  `consider-filter-blob-none-for-release-metadata` (metadata branch),
  `prefer-jest-30-for-jest-29`,
  `missing-test-worker-tuning-for-standard-runner`,
  `missing-gradle-build-cache` (GHA path + Gradle command helpers),
  `prefer-nextest-for-heavy-rust-tests` (Cargo workspace resolution on cached
  scan files), `hatch-without-uv-installer`, `pdm-without-use-uv`,
  `prefer-node-run-over-npm-run` (GHA path), `prefer-elasticmq-native-image`,
  `prefer-mockserver-9-1`, and `prefer-uv-0-12`.
- Repository diagnostics foundation: `src/repository_diagnostics.blood` with
  collector registry dispatch (`registered_repository_diagnostic_ids`), gate-
  compatible collector entry points, repository-scope diagnostic builder, and
  collectors `gradle-parallel-not-enabled`,
  `gradle-build-cache-not-configured`,
  `prefer-typescript-5-performance-milestone`, and
  `prefer-typescript-7-native-compiler`, `detected-large-barrel-file`
  (static source-audit import/re-export graph + wildcard barrel traversal), and
  `prefer-explicit-import-extensions` (extensionless relative import audit),
  and direct-import collectors (`prefer-direct-date-fns-imports`,
  `prefer-direct-lodash-es-imports`, `prefer-direct-ramda-imports`,
  `prefer-direct-rxjs-imports`, `prefer-direct-recharts-imports`,
  `prefer-direct-react-use-imports`, `prefer-direct-material-ui-v4-imports`,
  `prefer-direct-antd-imports`, `prefer-direct-ant-design-icons-imports`,
  `avoid-lucide-dynamic-icon`, `prefer-direct-react-icons-imports`,
  `detected-large-files` (cached file-size scan with CSV/binary breakdown and
  sparse-checkout awareness), `large-jest-snapshot` (inline/external snapshot
  line limits with suppression-aware inline parser), `prefer-pydantic-v2`,
  `outdated-pydantic-v2`, `avoid-mui-barrel-imports`,
  `avoid-svg-component-imports`, `prefer-direct-effect-imports`,
  `prefer-direct-mui-core-imports`, `prefer-direct-visx-imports`,
  `prefer-direct-tremor-imports`, `prefer-direct-react-bootstrap-imports`,
  `prefer-direct-headlessui-react-imports`,
  `prefer-direct-headlessui-float-react-imports`,
  `prefer-direct-angular-material-imports`,
  `avoid-lucide-angular-icons-registry`,
  `prefer-direct-tabler-icons-imports`, `prefer-direct-heroicons-imports`,
  `prefer-direct-font-awesome-imports`, `outdated-husky-version`,
  `redundant-bootstrap-in-husky-hook`, `prefer-numpy-2-5`,
  `prefer-polars-2-1`, `prefer-scipy-1-18`,
  `prefer-pandas-v2-or-polars`, `prefer-pandas-3-1`,
  `prefer-azurite-3-36`, `consider-msw-3-upgrade`,
  `prefer-nock-memory-fixes`, `prefer-moto-5-1-21`,
  `consider-mypy-2-upgrade`, `prefer-mypy-2-performance-milestone`, and
  `prefer-mypy-performance-milestone`) wired into CLI scans (including
  `--repository-only` filtering). Mypy version detection covers exact pins in
  uv/poetry locks and dependency declaration files. Husky signals now include version
  spec/location, hook file contents, and lint-staged pattern/command counts;
  scientific Python dependency scans cover uv/poetry locks and declaration
  files (pyproject, requirements, setup.cfg, Pipfile). `source_audit.blood` provides source-audit
  parsing (default/named/namespace/re-export/type-only import classification,
  local aliases, JSX-props-used suppression for SVG component imports),
  reference resolution, barrel detection, and inline+external snapshot
  scanning. Blood has its own token parser (not an oxc dependency) with
  scope-aware snapshot provenance, full SFC/template extraction, tsconfig/
  jsconfig/workspace package resolution, and scan warning emission; remaining
  architecture-specific differences (Oxc exact syntax rejection, worker pool
  and report-level warning transport) are documented in
  `docs/internal/source-audit-port-gap-2026-12-27.md`.
- Repository scan/signals foundation: synchronous `RepositoryScanContext`
  (path resolve/exists/read, package.json parse/dependency index, sorted walk,
  workspace manifests, preloaded config/file cache) and lean preloaded-cache
  signal collector (npmrc/lifecycle hooks, eslint/oxlint/prettier/python/husky,
  frameworks/jest/typescript/tailwind, composite actions, monorepo markers,
  stacked-diff evidence, package-lock/pnpm/yarn classic+berry/bun lockfile
  version resolution, workflow/job feature sets, peer similarity matching and
  similar-workflow consensus indexes (concurrency, timeout, dependency cache,
  deep checkout, paths filter, non-code ignore) and repository precedents
  wired into CLI scans, including dependency-cache/setup-cache/shallow-checkout
  precedents and throttled heavy-schedule precedents. Consensus/precedent
  enrichment is applied to missing-concurrency, missing-timeout-minutes,
  missing-paths-filter, missing-path-ignore-for-non-code,
  deep-checkout-without-need, missing-dependency-cache,
  outdated-setup-action-without-cache, redundant-manual-cache-with-setup-action,
  and scheduled-heavy-workflow-without-throttling. Native package signals,
  Gemfile-derived Rails/Ruby versions, Husky hook command counts, and
  reusable-workflow graph wiring are collected in CLI scans. Source audit is
  Blood-native.
- Output: `reporters_text`, `reporters_json`, `reporters_github`,
  `reporters_gitlab`, `reporters_fingerprint`, `reporters_sarif`,
  `reporters_markdown`, `reporters_handoff`, plus CLI option parsing
  (`cli_options`) and pipeline/filtering (`cli_pipeline`): file or directory
  scan, relative `.github/workflows/...` paths, `--format` (all seven),
  `--mode`, `--top`, `--fail-on`, `--exit-zero`, `--workflow-only`,
  `--repository-only`, `--findings-only`, `--show-workflows`,
  `--show-all-locations`, `--version`, option-prefix resolution.
  `--fix`/`--diff` apply or preview suggested edits through `fix_engine.blood`.
  Unsupported flags such as `--list-rules`, `--timings` and `--json` are
  rejected with exit 2 to match the TS CLI.
- Performance/correctness optimizations verified by benchmarks:
  - `WorkflowStep.with_cache`, `WorkflowJob.raw_value`, per-node
    `facts_cache`/`disabled_cache`, `WorkflowDocument.facts_cache` and
    `trigger_facts_cache`; `fill_workflow_fact_caches` fills them once per scan.
  - Field-level YAML access (`field_value`, node-navigated defaults) avoids
    repeatedly materializing the whole document/job/step tree.
  - `rule_meta_for` gates (`skip_if`, `required_features`, `max_findings`)
    applied in `evaluate_all_workflow_rules`, matching TS workflow findings.
  - UTF-8-safe copying (`utf8_char_end`) in command/shell/workflow scanners.
- GitLab CI: minimal `src/gitlab_ci.blood` document model plus
  `missing-timeout-in-minutes-gitlab-ci` rule (`--gitlab-ci` auto-discovery uses
  `.gitlab-ci.yml` / `.gitlab-ci.yaml` from directory targets or direct file
  targets; hidden `.` template jobs and explicit `timeout` skipped; heavy job
  name/script detection). CLI merges GitLab findings/workflow counts with GHA
  scan; `--repository-only` excludes workflow-scoped GitLab findings. Tests:
  `src/gitlab_ci_tests.blood`; CLI fixture verified line/score/message.
- Buildkite CI: `src/buildkite_ci.blood` model (`steps` mapping/sequence,
  group flattening, wait/block/trigger/skip, timeout_in_minutes, plugins with
  base names/paths/docker-compose services/config paths, parallelism, matrix
  count, command/label locations, artifact_paths, env COMPOSE_FILE, pipeline
  cache attribute, if/if_changed/branches/depends_on/cancel flag/checkout/
  command/input/metadata-presence flags) plus all 5 Buildkite-specific rule
  files and 3 general Buildkite rules via `src/buildkite_rules.blood`:
  `missing-timeout-in-minutes-buildkite`,
  `buildkite-node-modules-cache-with-npm-ci`,
  `buildkite-parallelism-without-test-splitting`,
  `missing-dependency-cache-buildkite`,
  `buildkite-docker-compose-run-without-prebuild`,
  `skip-checkout-on-annotation-steps`, `missing-cancel-on-build-failing`, and
  `missing-if-changed`. General Buildkite rules include repo-script deployment
  tracing (`docker push`, `buildkite-agent pipeline upload`), AWS S3/CloudFront
  publication detection with option values, Docker `--push` flag handling,
  branch/if pinning, annotation-only step filtering, and heavy-command/script
  tracing. Cross-CI non-GHA branches now also cover
  `docker-build-without-layer-cache` / `missing-dependency-cache` in
  `src/cross_ci_rules.blood` for Buildkite/CircleCI/GitLab (CircleCI
  setup_remote_docker docker_layer_caching, cache-step suppression,
  override-with coverage; GitLab job/root/default cache suppression and
  per-script-line locations), non-GHA `prefer-node-run-over-npm-run`
  (GitLab image map/scalar node-version, CircleCI docker image node version,
  repository .node-version/.nvmrc/engines detection, lifecycle hook
  compatibility and npmrc/evidence compatibility), and
  `jvm-cds-opportunity-for-repeated-startup`
  (`src/repository_diagnostics_jvm_cds.blood`: JVM command parsing for
  java/mvn/mvnw/gradle/gradlew, runtime/rust option trimming, CDS/native-image
  exemptions, JVM test patterns, matrix/Spring Boot/booster scoring, and
  quoted-run value location fallback). Buildkite model now preserves
  if/if_changed/branches/depends_on/cancel/checkout/input/metadata/command
  presence; CircleCI step preserves docker_layer_caching; GitLab preserves
  script line locations and cache fields. CLI discovers
  `.buildkite/` / `buildkite/` YAML/JSON and root `pipeline.*` targets, scans
  direct buildkite files, preloads default root compose files, and merges
  findings/workflow counts/timings. Tests: `src/buildkite_ci_tests.blood`;
  fixtures verified rule/severity/confidence/score/location/message/aiHandoff
  parity with TS for the ported Buildkite rules (CLI score bonus can differ
  when unported general Buildkite rules are absent). Buildkite fidelity now
  covers plugin weight classification, heavy command semantics, Makefile and
  shell-script command-reference tracing, nested plugin config compose files,
  and per-command locations; all 18 `buildkite-*` fixtures match TS in full
  mode.
- CircleCI CI: `src/circleci_ci.blood` model (jobs, steps, docker image refs,
  executors, workflows/invocations/alises/requires/matrix/override-with,
  shell/resource_class/working_directory/parallelism) plus rules in
  `src/circleci_ci.blood` / `src/circleci_rules.blood`:
  `circleci-checkout-uses-full-clone`, `circleci-legacy-convenience-image`,
  `circleci-unnecessary-setup-remote-docker`,
  `circleci-node-modules-cache-with-npm-ci`,
  `circleci-parallelism-without-test-splitting`,
  `circleci-checkout-with-full-workspace`, `circleci-jest-without-max-workers`,
  `circleci-duplicate-test-across-jobs`, and `consider-faster-ci-provider`
  (CircleCI jobs; GitHub runner/provider classification is also ported in
  `src/repository_diagnostics_consider_provider.blood`). CLI discovers
  `.circleci/config.yml` / `.circleci/config.yaml` and direct targets; direct
  `.circleci` / `.buildkite` file repo-root resolution now matches TS workflow
  paths. Tests: `src/circleci_ci_tests.blood`; fixtures verified exact
  rule/severity/confidence/score/location/message/aiHandoff parity with TS for
  the ported CircleCI rules. All 8 CircleCI rule files now have ports; job
  groups/aliases/parameters/filters, pre/post steps, conditional steps, local
  commands expansion, and workflow invocation locations are matched (see
  CircleCI fidelity note below).
- Repository diagnostics: added `prefer-ruff-format-over-black`,
  `prefer-ruff-import-sorting-over-isort`, `hatch-without-uv-installer`,
  `pdm-without-use-uv`, `prefer-mypy-num-workers`,
  `python-top-level-heavy-client-init`, and `pyramid-config-scan-unrestricted`
  repository-scoped collectors in
  `src/repository_diagnostics_python_more.blood` /
  `src/repository_diagnostics_python_sources.blood` (preloaded Python project
  directories and all .py files, cached config/source evidence locations,
  workspace subproject support, mypy num_workers config/flags/env parsing,
  top-level heavy client initializer detection, Pyramid config.scan unwanted
  directory detection, `prefer-mise-over-asdf`, `pytest-testpaths-unconfigured`,
  and `pytest-norecursedirs-override` with pytest workflow/config gating),
  plus `avoid-eslint-plugin-prettier`, `avoid-prettier-eslint`,
  `prefer-bun-fmt-over-prettier`, and `prefer-unused-code-check-in-ci` in
  `src/repository_diagnostics_js_prettier.blood` (comment-aware ESLint config
  evidence, Prettier location, knip/fallow/dependency checks), plus
  `prefer-oxlint-over-eslint` and `prefer-oxfmt-over-prettier` repository
  collectors in `src/repository_diagnostics_js_linters.blood` (plugin
  compatibility severity/notes, evidence locations), plus
  `pytest-xdist-installed-but-not-used` and
  `consider-oxlint-warning-rules-off-in-ci` repository collectors (script
  indirection, addopts/flag guards, JSON config rule/category warning counts,
  preloaded oxlint config files), plus `nox-without-uv-backend` and
  `tox-without-tox-uv` repository collectors (noxfile/tox config locations,
  workflow command detection, nox/tox-uv guards), plus `prefer-python-3-11`
  repository collector in `src/repository_diagnostics_python_version.blood`
  (requires-python/setup.cfg/tox basepython/.python-version/runtime.txt
  constraints, OR-alternative compatibility handling and source locations),
  plus Next.js 12/13/14 and Storybook 6/7 minor-performance-milestone
  repository collectors in `src/repository_diagnostics_js_frameworks.blood`,
  Tailwind v4 upgrade/content-config and Lefthook-complexity collectors in
  `src/repository_diagnostics_js_tailwind_hooks.blood`,
  `cypress-github-action-uses-npm-run` and `playwright-config-uses-npm-run` in
  `src/repository_diagnostics_cypress_playwright.blood` (non-npm package manager
  detection, npm invocation extraction, Playwright webServer command parsing
  with CI-branch/quotes/comments), `cdk-duplicate-asset-hash`
  (`src/repository_diagnostics_cdk_more.blood`) and
  `consider-faster-python-type-checker`
  (`src/repository_diagnostics_python_type_checker.blood`, mypy invocation
  detection, alternative checker installation/blocker checks, custom config
  plugin handling), `consider-eslint-warning-rules-off-in-ci`
  (`src/repository_diagnostics_eslint_warnings.blood`, legacy/flat config
  warning-rule extraction, script indirection, ESC lint env/flags guards),
  Renovate config collectors `renovate-rebase-when-unconfigured`,
  `renovate-aws-sdk-grouping`, `renovate-cdk-deps-grouping`
  (`src/repository_diagnostics_renovate.blood`, config paths/JSON config,
  automerge/external-extends/preset guards, dependency grouping rules),
  `prefer-eslint-concurrency`
  (`src/repository_diagnostics_eslint_concurrency.blood`, exact semver
  package.json evidence, script scanning, scope/legacy config skips),
  deploy-config collectors `redundant-npx-or-bootstrap`,
  `prefer-node-run-over-npm-run`, `prefer-uv-pip-over-pip`, and
  `missing-make-j-flag` in `src/repository_diagnostics_deploy_configs.blood`
  (vercel.json / wrangler.toml / amplify.yml|x commands and locations),
  `recommend-rspack-over-webpack`
  (`src/repository_diagnostics_rspack.blood`, CRA dependency guidance, webpack
  5 config detection, custom plugin/compiler hook/devServer guards),
  `prefer-oxlint-type-check-over-tsc`
  (`src/repository_diagnostics_oxlint_type_check.blood`, package.json scripts,
  tsc --noEmit detection, oxlint/tsgolint/tsrs prerequisites), corrected
  `missing-gradle-build-cache` emitted id/docs path,
  `elixir-otp-version-performance` and
  `prefer-elixir-parallel-deps-compile`
  (`src/repository_diagnostics_elixir.blood`: .tool-versions / Dockerfile
  Elixir+OTP version findings, CircleCI Elixir orb evidence and Makefile
  target tracing with cached .circleci/Makefile files),
  `bundler-external-subpath-leak`
  (`src/repository_diagnostics_bundler.blood`: literal Vite/Rollup/webpack
  external entries, source import subpath scanning),
  `setup-node-cache-dependency-path-unset`
  (`src/repository_diagnostics_setup_node.blood`: nested lock files, checkout
  paths, working-directory and `cd`/`--prefix` install tracing),
  `prefer-nextest-for-heavy-rust-tests` repository collector
  (`src/repository_diagnostics_rust.blood`: root Cargo workspace membership,
  nextest config/workflow suppression),
  `outdated-datadog-lambda-extension` repository collector
  (`src/repository_diagnostics_datadog_extension.blood`: Dockerfile extension
  images, Terraform/Serverless/JSON layer ARN and extensionLayerVersion
  locations, Datadog workflow gate, all .json/.tfvars preloads),
  `cdk-asset-waste-files` and `cdk-bucket-deployment-memory-unconfigured`
  (`src/repository_diagnostics_cdk_assets.blood`: cdk.out manifest assets,
  waste-name/experimental artifact dirs, file-size thresholds, BucketDeployment
  constructor call-body scanning with memoryLimit/version checks),
  `jvm-production-image-uses-jdk-runtime`
  (`src/repository_diagnostics_jvm_runtime.blood`: JDK image heuristics, final
  stage alias/path exclusions, Java CMD/ENTRYPOINT detection, JDK-tool RUN
  guards, artifact-copy/multi-stage/Gradle/Maven score adjustments),
  `dockerfile-runtime-inherits-build-environment`
  (`src/repository_diagnostics_docker_runtime.blood`: focused Dockerfile
  parser with flag/JSON-array support, Go/Rust direct compiler artifact
  tracking, WORKDIR/ENTRYPOINT/CMD resolution, stage inheritance chains,
  alias/path exclusions, and heavy-base suppression for the same Dockerfile),
  `dockerfile-runtime-copies-builder-rootfs`
  (`src/repository_diagnostics_docker_rootfs.blood`: Docker build stage
  context with ENV/WORKDIR/directories, COPY source/destination resolution,
  retained Go/Rust compiler artifacts (default Go output + cp/rm tracing +
  go.mod/package-main proof), target-stage extraction from build-push actions
  and docker build commands, alias/path exclusions and runtime mutation
  guards),
  `dockerfile-compiled-build-copies-source-layer`
  (`src/repository_diagnostics_docker_compiled.blood`: BuildKit source-bind
  evidence for Go/Rust/Java build stages, stage ancestry/export checks,
  artifact-only later-stage copies, location/message parity),
  `dockerfile-extracts-copied-archive`
  (`src/repository_diagnostics_docker_archive.blood`: reachable stage
  context, COPY archive input detection, tar/unzip extraction parsing with
  attached/long flags, same-RUN/separate cleanup, verification/mkdir/redirect
  handling, artifact-only export consumers, and workflow-generated archive
  inputs from npm pack/mv/tar/zip/rm tracing),
  `playwright-route-disables-http-cache`
  (`src/repository_diagnostics_playwright.blood`: Playwright package/nested
  config gate, candidate path/size filtering with UTF-16 limits, masked
  comment/string source scanning, test/context route receiver detection,
  local/transitive fixture module resolution, exact unroute/addInitScript
  diagnostic text and locations),
  `prefer-cargo-shear-in-ci`
  (`src/repository_diagnostics_cargo_shear.blood`: bounded Cargo workspace
  metadata parser, member globs/excludes/path-dependency/adoption resolution,
  execution-only coverage from cargo/cargo-shear/machete/udeps commands and
  machete action, config/workspace metadata/package metadata exemptions,
  unknown-coverage abstention, exact diagnostic text and location),
  `db-io-reduce` compose file inspection
  (`src/rules/shared/db_io_compose.blood` + rule context: compose file groups,
  service parsing, profiles/depends_on started-service tracing, tmpfs/flush
  checks, exact compose-service messages),
  `prefer-inner-loop-checks`
  (`src/repository_diagnostics_inner_loop.blood`: policy/skill/Claude hook
  evidence gating, check-only job classification with script recursion and
  shell/help exclusions, GitHub API activity telemetry via git/curl process
  calls with request budget and private-repository checks, timezone/date
  arithmetic, activity override seam for tests, exact message/score/location),
  and registration of the already-ported
  `terraform-parallelism-unconfigured` collector. The pythonHeavy
  collectors check workflow tool presence (`hasPython`) and the JS Prettier/
  ESLint collectors check `hasNpmEcosystem` like TS; ignored root directories
  (`.git`, `node_modules`, etc.) are recorded in scan dirs so norecursedirs
  parity works in CLI scans. Registered and wired into
  `collect_repository_diagnostics`; fixtures verified exact
  rule/severity/confidence/score/scope/workflow/location/message parity with TS
  under `--repository-only`. Repository diagnostics now carry
  `DiagnosticSource` kind Repository, and `--repository-only` now matches TS by
  excluding non-repository workflow-rule findings (only the two TS
  repository-scoped workflow rules remain eligible).
- CLI pipeline parity: strict-mode fallback severity promotion
  (`missing-paths-filter`, `missing-path-ignore-for-non-code`,
  `missing-concurrency`, `missing-timeout-minutes`,
  `missing-dependency-cache`, `deep-checkout-without-need`,
  `deep-checkout-excessive-depth`, `prefer-sparse-checkout-for-scoped-workflow`)
  and limited actions priority (+30 to the top 3 non-repository findings after
  mode filtering) are now applied before sorting. Tests in
  `src/cli_pipeline_tests.blood`.
- All remaining `scope: all` cross-CI branches ported in
  `src/cross_ci_more_rules.blood` for Buildkite/CircleCI/GitLab: docker bake
  unused/cache-disabled/buildx, redundant npx, repeated install, npm global
  upgrade/wasteful, Prisma migrate dev, DynamoDB Local memory/3.1 baseline,
  npm audit, mise-over-nvm, prek-over-pre-commit, duplicate Prettier check,
  OS-package caching, docker load-true, frozen lockfile, and Gradle build cache
  (command + CircleCI Gradle orb evidence, including orb aliases/workflow job
  refs). Buildkite per-command locations and GitLab job-value locations now
  match TS. All 7 `cross-platform-*` fixtures match TS exactly.
- Mixed-CI repository diagnostics primary workflow parity: primary path now
  considers GHA workflows plus discovered GitLab/Buildkite/CircleCI documents
  using the same lexicographic selection as TS, so mixed-repo diagnostics point
  at `.circleci/config.yml` / `.gitlab-ci.yml` / `.buildkite/...` when earlier.
- CircleCI fidelity closed for job-groups (alias/requires/parameter/filter
  expansion), invocation `override-with`, `pre-steps`/`post-steps` effective
  steps and invocation locations, local `commands` expansion, `when`/`unless`
  conditional expansion and confidence downgrade, parameter defaults/overrides,
  workflow filters and invocation co-run checks, and GitHub-style YAML merge
  keys. Buildkite fidelity closed for plugin weight classification, heavy
  command semantics (including `go` only for `missing-if-changed`), Makefile
  and shell-script command-reference tracing, nested plugin config compose
  files, and per-command locations. All 83 `circleci-*` and 18 `buildkite-*`
  fixtures match TS exactly in full mode.
- Repository diagnostics extra parity: package.json script delegation
  (`prefer-node-run-over-npm-run`), non-GitHub CI Python type-checker
  detection (`consider-faster-python-type-checker`), JS-ecosystem gating for
  package-script repos, and Babel script-string detection for
  `recommend-swc-over-babel`.
- Residual CI-model edge cases remain (matrix/expression resolution in every
  rule, orb-backed command internals). All registered repository diagnostics
  are ported; full-mode fixture parity across all 629 fixtures now matches the
  TS CLI on normalized finding fields, checked by `blood/scripts/parity.ts`.
- Tests: `blood check` ok; `blood test` 1423 passed / 0 failed; release build
  ok.

## Parity harness and crash fixes (2026-12-27)

- Synced `prefer-parallel-checkout-for-large-checkout` and
  `prefer-parallel-submodule-fetch` with their shared gitmodules/decision
  helpers, TS reference docs/formal, 5 fixtures (629 total), and tests.
  `.gitmodules` is preloaded and visible file counts mirror the TS scanner
  index (embedded Blood `walk` package + ignored-directory filtering).
- Synced `prefer-fast-cache-action` and
  `prefer-linux-cross-compile-for-apple-build` (plus 4 fixtures; 616 total)
  into Blood; Fast Cache Action is also recognized as a manual cache step and
  by repeated-bootstrap setup fingerprints.
- Fixed UTF-8 slice traps in `jsp_blank_comments` (non-ASCII JS/TS config
  comments/strings) and bounds-check traps on bare shell redirections in
  `blacksmith_shell_preserves_builder` / shell-environment helpers.
- Repository inventory now uses git (`git ls-files --cached --others
  --exclude-standard`) when the scan root has `.git`, with the filesystem walk
  as fallback; large-file candidates use a tracked-only `git ls-files`
  inventory. This keeps ignored/untracked files out of repository diagnostics.
- `blood/scripts/parity.ts` differential harness compares normalized
  `--findings-only --format json` fields between TS CLI and Blood across
  fixtures, repository targets (`--repo`/`--corpus`), golden reporter outputs
  (`--golden`), and CLI options/exit codes (`--cli`). Pinned corpus:
  `blood/parity-corpus.json`. Verified 629/629 fixtures, golden reporter
  outputs and CLI cases (`--cli`) with 726 matched checks, plus 13/13 pinned
  repos matched, 0 mismatches/0 errors (2026-12-27 final rerun).
- Regression tests cover non-ASCII config scanning, bare redirection shell
  scanning, short slice helpers, and gitignore/hidden/untracked/large-file
  inventory parity.

## Verification snapshot (2026-12-27)

- Toolchain: Blood 0.0.24 (upgraded from 0.0.23); current 0.0.25 local runs
  also pass check/test and fixture parity (629/629).
- Toolchain: Blood 0.0.25 (0.0.24 minimum for cross-build notes below); `blood check` ok; `blood test` 1423 passed / 0 failed; `blood build --release`
  ok; workflow-only self-audit exits 0 with 0 findings.

## Final parity and quality pass (2026-12-27)

- Closed source-audit parity gaps: scoped `eslint`/`oxlint` suppressions
  (`no-restricted-imports`, `import/extensions`, `oxc/no-barrel-file`), Vue /
  Svelte / Astro script-region extraction, dynamic imports with barrel-graph
  exclusion, query/fragment extension handling, indentation columns, and
  multiline template-literal masking.
- Closed repository parity gaps: `pnpm-workspace.yaml` discovery and literal /
  glob package patterns, manifest-specific pnpm lockfile versions for Vitest
  milestones, root/uv-workspace-bound Python project directories, Docker and
  Terraform workflow gates, and test/fixture/example Dockerfile filtering.
- Rule engine: ported `SingularityTracker`, `classify_singularity`, and the
  quarantine gate in `should_evaluate_rule` (with regression tests).
- Scanner parity: Playwright computed `"route"` detection and conservative local
  binding exclusion; ESLint config comment stripping; Prettier YAML `#` comment
  masking and real dependency-name signal detection.
- Added seeded Blood property/fuzz tests (`src/fuzz_property_tests.blood`) for
  workflow YAML parsing, source audit/component masking, and shell scanners.
- Added `ddcostopsaas` and `actions-performance-lint` to
  `blood/parity-corpus.json` (13 pinned repos total).
- Final verification: `blood check` ok; `blood test` 1423 passed / 0 failed;
  `blood build --release` ok; parity 726 matched / 0 mismatched / 0 errors
  (693 fixture/golden/CLI targets) and corpus 13 matched / 0 mismatched;
  `bun run lint` + `bun run audit:static` pass on the merged main tree.
- 0.0.24 ownership tightening required cloning the pending archive extraction
  directory in `repository_diagnostics_docker_archive.blood`.
- CI adds Windows x86_64 (`windows-2025`, LLVM 21.1.8) alongside Linux x86_64
  and arm64. macOS arm64 build-only verification is opt-in via
  `workflow_dispatch` input `macos=true` because GitHub-hosted arm64 standard
  runners repeatedly cancel at the 15-minute queue limit; local macOS build
  passed with 0.0.24.
- CI runs `blood pkg fetch` before check/test/build; `git` pulls transitive
  `diff` whose provenance receipt is written by `pkg fetch` into the cached
  `v1/pkgs` store. Compiler cache (`objs/` and `v1/pkgs/` only) is cached per
  platform with OS/arch + Blood version + lock hash keys.

## Verification snapshot (2026-12-26)

- Toolchain: Blood 0.0.23 (upgraded from 0.0.22). Workspace cache is now in
  the user cache; the old repo-local `blood/.blood` (~6GB) was removed.
- Full-mode fixture parity: 612/612 fixtures match TS normalized fields
  (`ruleId`, `severity`, `confidence`, `score`, `scope`, `workflow`,
  `location`, `message`, `why`, `suggestion`, `measurementHint`, `aiHandoff`,
  `docsPath`) with 0 diffs / 0 errors.
- `blood check` ok; `blood test` 1300 passed / 0 failed; `blood build --release`
  ok.
- CLI wall-time (release binary vs TS `bun src/cli.ts`, median of 5 runs):
  - `sample-repo` workflow-only: Blood ~5.1ms vs TS ~104ms (~0.05x)
  - `workflow-efficiency-like` workflow-only: Blood ~5.1ms vs TS ~103ms
    (~0.05x)
  - `dd-trace-js` (27 workflows) workflow-only: Blood ~0.97s vs TS ~0.35s
    (~2.8x slower); full mode: Blood ~1.66s vs TS ~0.38s (~4.4x slower).
    Findings match TS on all benchmark targets (173/173 on `dd-trace-js`).
  - `fill_workflow_fact_caches` runs before repository signal collection, and
    `--workflow-only` skips repository diagnostics like TS.
- Cross-target build: `blood build --release --target x86_64-unknown-linux-gnu`
  still fails at link time on macOS because the host Apple `ld` receives GNU
  flags. An ELF-capable cross linker (GNU `ld`, LLVM `lld`, or mold) plus a
  Linux glibc sysroot is needed; GNU binutils specifically is not required.
  The musl static target needs a musl CRT/static libc sysroot.
- CI (`.github/workflows/ci.yml` `blood` job): native verification with Blood
  0.0.23 on macOS arm64 (`macos-latest`), Linux x86_64 (`ubuntu-24.04`), and Linux
  arm64 (`ubuntu-24.04-arm`): `blood check` -> `blood test` -> release build ->
  `--version` smoke + workflow-only self-audit.

## Verification snapshot (2026-12-25)

- CLI smoke checks passed for `--version`, `--help`, JSON
  report/findings-only array, text/markdown/handoff/sarif/github/gitlab
  formats, `--mode exploratory --top`, `--fail-on` exit codes, `--exit-zero`,
  `--show-workflows`, `--repository-only`, single-file scan,
  missing path exit 2, unknown/ambiguous option exit 2, `--fix`/`--diff` edits.
  `--list-rules`, `--timings` and `--json` match the TS CLI by exiting 2
  (unsupported), so the earlier smoke list over-claimed them.
- Benchmark median wall time (release binary, 7-9 runs; Blood 185 rules vs TS
  workflow-only 202 registered / 185 GHA-applicable rules + repo signals):
  - `sample-repo`: Blood ~3-4ms vs TS ~102-105ms (0.03-0.04x)
  - `workflow-efficiency-like`: Blood ~3ms vs TS ~100-106ms (0.03x)
  - `dd-trace-js` (27 workflows): Blood ~149-192ms vs TS ~360-431ms
    (0.41-0.45x)
  - Finding parity on `dd-trace-js`: Blood 170 vs TS 170, identical per-rule
    counts; `sample-repo` 6 vs 6; `workflow-efficiency-like` 6 vs 6. Text
    differences in score/why/aiHandoff come from deferred repository
    enrichment (precedent/consensus/similar workflows) and are expected.
- Benchmark gate: Blood is clearly faster than TS on workflow-only scans, so
  proceeding to repository signals/scan parity work is justified.

## Remaining GHA-applicable workflow rules (0)

All 188 GHA-applicable workflow rule ids are now registered and runnable on the
GitHub Actions path. All 21 `scope: all` workflow rules now also have
Buildkite/CircleCI/GitLab branches ported (GHA + cross-CI).

Former documented partial paths were completed on 2026-12-29:
`missing-make-j-flag` Makefile recipe-chain evidence, `prefer-frozen-lockfile`
Yarn/`.yarnrc.yml` and pnpm/`.npmrc` scan-context flows,
`missing-gradle-build-cache` scan-context branches, `ungated-heavy-job`
stacked-diff enrichment, and `consider-rust-nightly-parallel-frontend`
`.cargo/config(.toml)` evidence.

Other CI (`buildkite` 8, `circleci` 8, `gitlab-ci` 1) are ported with the
residual model edges listed below: GitLab 1/1, Buildkite 5/5
Buildkite-specific rule files plus all 3 Buildkite general rules
(`skip-checkout-on-annotation-steps`, `missing-cancel-on-build-failing`,
`missing-if-changed`), CircleCI 8/8 rule files plus
`consider-faster-ci-provider` for CircleCI jobs. All 83 `circleci-*` and 18
`buildkite-*` fixtures match TS in full mode. All registered repository
diagnostics are now ported; source audit is Blood-native (token parser,
scope-aware snapshots, SFC scripts, JSX props).

## Next

1. CircleCI/Buildkite matrix/expression/orb boundary model behavior remains
   aligned with TS behavior; unresolved orbs remain opaque as in TS.
2. Packaging targets are the per-platform native CI binaries (Linux x86_64,
   Linux arm64, Windows x86_64; macOS arm64 opt-in) plus signing. Cross-compiling
   from one host is not a requirement; optional `TARGET` builds need an
   ELF-capable linker/sysroot on the build host.

## Distribution

- `scripts/package-release.sh` builds `dist/ci-perf-lint`, creates
  `ci-perf-lint-<version>-<os>-<arch>.tar.gz`, writes `.sha256`, `SHA256SUMS`,
  and `release-manifest.json`, supports `TARGET` cross-compilation labels,
  optional OpenSSL/minisign/custom-hook signing (`SIGN_KEY`, `MINISIGN_KEY`,
  `SIGNING_COMMAND`, `REQUIRE_SIGNING`), and runs a host `--version` smoke
  test (skipped for cross targets). `scripts/verify-release.sh` verifies
  checksum, manifest, and signatures. `PACKAGING.md` documents usage;
  `dist/` is ignored.
- Verified locally: unsigned and OpenSSL-signed `ci-perf-lint-1.7.0-darwin-arm64.tar.gz`
  archives pass `verify-release.sh` (signature verified with generated RSA
  public key). Cross-target build attempted with
  `--target x86_64-unknown-linux-gnu`: Blood compilation succeeded but the
  native link failed because the host Apple `ld` received GNU flags
  (`ld: unknown options: --hash-style=gnu --eh-frame-hdr ...`). An ELF-capable
  cross linker (GNU `ld`, LLVM `lld`, or mold) and Linux glibc sysroot are
  required on the build host; GNU binutils specifically is not mandatory. The
  musl static target needs a musl CRT/static libc (`BLOOD_MUSL_SYSROOT`).
  Signing keys/production release pipeline remain operator-supplied.

## Notes

- `CONVENTIONS.md` records Blood language gotchas learned during the port.
- `BLOOD-NOTES.md` records deeper language bugs/feature requests.
- Cross-platform (`scope: all`) rules now have GitHub Actions, Buildkite,
  GitLab, and CircleCI branches ported; Buildkite/CircleCI/GitLab document
  model fidelity still has the partial items listed above.
- Repository enrichment covers concurrency, timeout, paths-filter,
  non-code-ignore, deep-checkout, missing-dependency-cache, setup-cache/outdated-setup,
  redundant-manual-cache, scheduled-heavy-workflow, release downstream guard,
  and blob:none release/diff precedents; Makefile recipe chains and local
  composite action expansion are ported.
- Toolchain is 0.0.25; workspace caches live in the user cache
  (`<cache>/v1/ws/`). The old repo-local `blood/.blood` from <=0.0.22 (~6GB) was
  removed; `blood cache prune [--dry-run] [--max-gb N]` is available if needed.

## Performance pass (2026-12-27)

- Fixed non-advancing `find` loops in `missing_fail_fast_cancellation` that hung
  on real workflows (`blood` ci.yml and `terraform-provider-github` ci.yaml);
  added substring-word regression tests.
- Eliminated deep copies of `RepositoryScanContext`, `RuleContext`,
  `WorkflowDocument`, jobs, steps, and workflow lists from repository
  collectors and workflow rules; read-borrow helpers and direct context scan
  matches replace per-collector/per-call clones.
- `YamlDoc` location now uses a per-document line-start index; `yd_doc_of` /
  `yd_src_of` return borrow views instead of deep-cloning the parsed YAML
  document/source on every field lookup. Added cached `WorkflowStep.env_cache`
  shared by rules, and fast paths for composite-action expansion and workflow
  fact-cache filling (in-place, no extra workflow copies).
- Single-pass repository inventory caches (`inventory_files`, sorted paths,
  Dockerfile and Terraform path lists) reused by `walk_files`, `cached_paths`,
  and collectors. Workspace manifest discovery is cached on the scan context
  and shared by Jest/signals/diagnostics; `load_package_json` reuses cached JSON
  values/text without re-reading or re-parsing.
- Lockfile and package.json dependency evidence is parsed once per scan into
  cached maps (`package_dep_specs`, npm/pnpm/yarn/bun version maps). Pnpm
  lockfile parsing has a line-based root-importer fast path with YAML fallback,
  chunked project-document/tab normalization, lazy skipping when no declared
  dependencies exist, and peer-suffix-safe version parsing; Bun lock comment
  stripping also uses chunk copies.
- Source-audit parsing runs once per repository-diagnostics dispatch and shares
  its result across the five source-audit collectors; import line positions are
  tracked incrementally instead of rescanning the file per line.
- Added tests for pnpm fast-path variants (quoted keys, peer suffix, boot
  document/tabs, legacy no-importers fallback), workspace cache reuse,
  cached inventory filtering, multiline source-audit locations, and fail-fast
  substring termination. Added `blood/scripts/perf-probe.ts` for median
  wall-time comparison against TS.
- Measurements on local repos (median of 5 runs, release Blood vs TS):
  - fast-cache-action: 1915ms -> 331ms (4.2x max, RSS 46.0 -> 42.6MB) vs TS 372ms
  - actions-performance-lint: 2332ms -> 538ms (4.3x, RSS 138.2 -> 114.6MB) vs TS 348ms
  - blood: 4149ms -> 1489ms (2.8x, RSS 128.3 -> 114.9MB) vs TS 926ms
  - moment2: 780ms -> 256ms (3.0x, RSS 129.0 -> 86.6MB) vs TS 505ms
  - ddcostopsaas (269KB pnpm lock): 106ms -> 82ms vs TS 141ms
  - terraform-provider-github: 375ms -> 166ms (2.3x) vs TS 176ms
- Verification: `blood check` ok; `blood test` 1345 passed / 0 failed;
  parity fixtures/golden/CLI 721 matched / 0 mismatched (688 targets);
  repo corpus 11/13 matched (2 pre-existing repo-level mismatches before this
  perf pass: ddcostopsaas nested Vitest manifest and actions-performance-lint
  fixture Dockerfiles).

## CLI performance (2026-12-29)

Compared with `2caa450` on Apple M1, macOS 27.3.1, Blood 0.0.26. Both
binaries were built locally with `--release --lto off --strip-blame`.
Median wall time in ms for `--findings-only --format json`, one warm-up
and seven measured runs per binary, alternating which binary ran first:

| Input | Default | Workflow only | Repository only |
| --- | ---: | ---: | ---: |
| Working checkout | 151.6 → 112.1 | 127.4 → 90.9 | 86.8 → 61.4 |
| fast-cache-action `a8d350b` | 286.0 → 207.7 | 249.2 → 178.3 | 132.3 → 89.6 |
| blood `0b1897c` | 1564.5 → 1054.1 | 1209.9 → 805.2 | 1006.0 → 732.1 |
| setup-node `ebcb37d` | 133.9 → 107.0 | 170.7 → 89.5 | 100.6 → 74.1 |

The CLI reuses the inventory for the 80,000-file fallback and skips file
size collection and JS source audit prefetch in workflow-only mode.
Workflow scoring shares ASCII folding, and command parsing consumes token
ranges directly. On the Blood archive, `blood profile --release --alloc`
before and after the shell changes alone reported 2330.6 → 1530.8 MiB
of cumulative allocations. Default-mode peak RSS for the entire change
was nearly flat (61.0 → 60.4 MiB); workflow-only fell from 56.3 to 43.6 MiB.

Full JSON excluding `scannedAt`, stderr and exit status matched across
25 pinned OSS archives and the working checkout in all three scopes.

### Shared workflow analysis

A temporary instrumented build identified repeated Gradle discovery and
command classification across workflow rules. The CLI now checks Gradle
usage once for the workflow rules and shares semantic steps across seven
consumers. Shell parsing copies spans between substitutions, comments and
separators. The CUDA rule checks install commands once per step and still
honors GPU evidence appearing later in the job.

Same protocol as above, with `602b49b` as the new baseline. Compare within
each row because host load varied between runs.

| Input | Default | Workflow only | Repository only |
| --- | ---: | ---: | ---: |
| Working checkout | 128.7 → 92.1 | 100.2 → 74.6 | 70.5 → 65.4 |
| fast-cache-action `a8d350b` | 281.5 → 204.5 | 250.2 → 184.4 | 100.9 → 92.4 |
| blood `0b1897c` | 945.4 → 620.4 | 895.9 → 515.3 | 364.2 → 312.6 |
| setup-node `ebcb37d` | 77.1 → 67.4 | 66.8 → 58.0 | 46.9 → 44.4 |

The same 78 report comparisons passed. With `CI_PERF_LINT_DUMP_STATE=1`,
all 12 comparisons on these four inputs also matched. Peak RSS on the
Blood archive was 59.5 → 59.6 MiB for default scans and 43.8 → 39.2 MiB
for workflow-only scans.

### Rule metadata and shell evidence

The CLI now builds the workflow rule list, implication graph and implied
ID set once per scan. Two npm rules and the Docker build rule share
per-step command flags. Repository checks derive direct and unwrapped
invocations from one parse. Candidate checks for pip, CDK and Torch
fall back to parsing when quotes or escapes could split a tool or package
name.

Same M1 protocol as above, compared with `1b06375` (median ms):

| Input | Default | Workflow only | Repository only |
| --- | ---: | ---: | ---: |
| Working checkout | 83.6 → 78.3 | 67.9 → 63.7 | 57.2 → 54.7 |
| fast-cache-action `a8d350b` | 155.5 → 145.9 | 139.5 → 131.0 | 85.0 → 77.9 |
| blood `0b1897c` | 627.5 → 542.1 | 530.6 → 463.4 | 315.8 → 275.0 |
| setup-node `ebcb37d` | 68.5 → 66.6 | 58.7 → 57.0 | 45.1 → 43.8 |

On the Blood archive, one release allocation profile per version reported
5.51 → 4.70 million allocations and 1157.1 → 923.0 MiB cumulatively.
Default peak RSS stayed near 60 MiB (60.3 → 60.1). All 78 report
comparisons and 12 state comparisons matched.

### Parallel workflow analysis

Compared with the preceding local build (including shared shell evidence),
using the same M1 protocol and default pool width. YAML reads and parsing,
semantic classification and read-only rule evaluation use up to eight
workers for four or more workflows. The coordinator applies results in
the original order in batches of at most 32 workflows, including the
stateful `missing-concurrency` check. Repository-only rule evaluation and
the cross-workflow precheck pass stay sequential.

| Input | Default (ms) | Workflow only (ms) | Repository only (ms) |
| --- | ---: | ---: | ---: |
| Working checkout | 78.8 → 69.5 | 65.8 → 55.3 | 57.4 → 55.2 |
| fast-cache-action `a8d350b` | 142.1 → 114.7 | 117.7 → 90.1 | 97.1 → 99.1 |
| blood `0b1897c` | 1229.0 → 695.9 | 782.6 → 513.7 | 601.2 → 555.2 |
| setup-node `ebcb37d` | 90.1 → 83.2 | 75.3 → 74.9 | 71.0 → 67.3 |

Blood default peak RSS was 61.0 → 60.8 MiB; workflow-only was
39.7 → 41.1 MiB. Host load varied substantially. Separate full-scan
comparisons with `BLOOD_THREADS=2,4,8` each favored the new build, but
the single-thread result changed direction on repetition. These settings
control pool width, not CPU affinity. A single `npm ci` workflow at width
8 measured 11.47 → 11.45 ms over 51 runs.

All 78 report and 12 state comparisons matched. The executable smoke test
also compares reports and stderr at widths 1 and 4 for 35 valid workflows
and two parse errors, covering the batch boundary.
