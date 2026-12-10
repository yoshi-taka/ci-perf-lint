# Agent Guide

This repository is a Bun + TypeScript CLI for statically auditing GitHub Actions workflow performance.

Keep changes scoped to the behavior area requested, and prefer existing helpers and rule patterns over new abstractions.

Use `bun` not `npm` for package management and script execution.

## Workflow

**NEVER push without asking.** Ask before every push, commit, tag, or publish operation.
Changes are reviewed locally first. Only push when explicitly told to.
Before every commit, ensure `bun run lint` passes; the lefthook pre-commit hook runs `lint` + `audit:static`.

## Main Entry Points

- CLI wrapper: `src/cli.ts`
- CLI parsing and command flow: `src/main.ts`
- Repository analysis orchestration: `src/repo.ts`
- Workflow parsing: `src/workflow.ts`
- Report entrypoint: `src/reporters.ts`; rendering: `src/reporters-render.ts`

## Rule And Diagnostic Flow

Workflow YAML rules:

- Rule interface and execution: `src/rule-engine/`
- Rule registry: `src/rules/index.ts` (rule list generated into `src/rules/registry.generated.ts`)
- Individual workflow rules: `src/rules/*.ts`
- Workflow diagnostic builder: `src/rules/shared/diagnostics.ts`
- Workflow helper families:
  - `src/rules/shared/workflow-triggers.ts`
  - `src/rules/shared/workflow-jobs.ts`
  - `src/rules/shared/workflow-setup-actions.ts`
  - `src/rules/shared/workflow-caches.ts`
  - `src/rules/shared/workflows.ts` remains as a compatibility barrel

Repository-wide diagnostics:

- Collector registry and gates: `src/repository-diagnostics/index.ts`
- Repository scan context: `src/repository-scan-context.ts`
- Repository signals: `src/repository-signals.ts` (split across `repository-signals-*`, `repository-framework-signals.ts`, `repository-tooling-signals-*.ts`)
- Repository signal types: `src/repository-signals-types.ts`
- Repository diagnostic builder: `src/repository-diagnostics/diagnostics.ts`
- Native source audit (`src/repository-diagnostics/`): `source-audit.ts` (context cache/discovery), `source-audit-parser.ts` (shared AST facts), `source-barrel-graph.ts` (bounded relative-reference graph), `jest-inline-snapshots.ts` (Jest provenance/scopes)
- `src/repository-tooling-signals.ts` is a thin re-export barrel; collectors live in `src/repository-tooling-signals-{babel,eslint,js-tools,other,python,tailwind-ts}.ts`.

Shared output types live in `src/types.ts`.

## Docs To Check

- 検証記録などの内部向けドキュメントは、既存の配置を確認して `docs/internal/` に置く。`docs/` 直下やルートの `internal/` に新設しない。
- AI readability plan: `docs/ai-readability-priorities.md`
- Rule addition guide: `docs/adding-a-rule.md`
- Current refactoring order: `docs/refactoring-priorities.md`
- Test and fixture policy: `docs/testing-policy.md`
- Rule explainers and current registry notes: `docs/rules/README.md`

## Adding Or Editing Rules

- ルールの重要度は原則として `warning` を提案する。やむを得ない場合のみ、理由を明示して `suggestion` を提案する。
- ルール追加・修正時は、実リポジトリで false positive / false negative を確認する。
- 手順と詳細は `docs/adding-a-rule.md`。

よく詰まる点:

- rule は `bun run generate-rule-registry` で登録（`src/rules/registry.generated.ts` を再生成）。collector は `src/repository-diagnostics/index.ts` に手動登録する（import だけでは動かない）。
- `docs/rules/{rule-id}.md` を作り、`docs/rules/README.md` にも載せる。
- fixture は `bun run new-fixture <name>`（dir作成 + `test/fixtures.generated.ts` 再生成）で追加し、`test/analyze-repository-*.test.ts` に絞ったテストを書く。
- 決定的順序を保つ: collector はアルファベット順の隣に挿入する（rule は id 順で生成される）。
- 新しい import を `src/rules/shared/workflows.ts` 経由にしない。

型ごとの差:

- workflow rule: `src/rules/` に置き、`buildDiagnostic(...)` を使う。
- repository-wide diagnostic: `src/repository-diagnostics/` に置き、`buildRepositoryDiagnostic(...)` と最も狭い gate を使う。

Shortcut commands:

- `bun run new-rule <rule-id>`: scaffolds `src/rules/{rule-id}.ts` and `docs/rules/{rule-id}.md`, then regenerates the rule registry.
- `bun run generate-rule-docs`: regenerates the rule list in `docs/rules/README.md` from the current registries.

## Cross-Platform And Dual-Source Rules

- CI 4種（GitHub Actions / Buildkite / CircleCI / GitLab CI）: `docs/adding-a-rule.md` → "Cross-Platform Rules"。
- `package.json` + workflow YAML の二面: `docs/adding-a-rule.md` → "Dual-Source Rules"。

## Test Locations

- Repository analysis behavior: `test/analyze-repository-*.test.ts`
- Reporter behavior: `test/boundary-reporter.test.ts`, `test/reporters-workspace-summary.test.ts`
- Reporter rendering details: `test/reporters-render-report.test.ts`
- Reporter aggregation details: `test/reporters-aggregation.test.ts`
- CLI behavior: `test/cli.test.ts`
- Shared fixtures list: `test/fixtures.ts` (generated map in `test/fixtures.generated.ts`)
- Shared test helpers: `test/helpers.ts`
- Scenario fixtures: `test/fixtures/`

Fixture names generally use:

- `*-like` for cases expected to trigger a finding.
- `*-ok` for cases expected not to trigger that finding.

## Verification

検証は変更範囲に合わせる。ドキュメントのみの変更は内容・リンク・差分確認のみ。lint・static audit・全テストは回さない。

For code changes, run lint + knip + tests after completing work, not incrementally during work.

During iteration, run only related tests; run the full suite before commit/push.

```sh
bun run test:related   # maps changed files to related tests; --list to preview
bun run lint
bun run audit:static
bun run test
```

`bun run test` runs `bun test` under `scripts/run-bounded.ts` (memory/time bounds, `--parallel=2 --no-isolate --randomize`) with `AGENT=1`, including fuzz tests. Use `bun run test` not bare `bun test`.

For narrow test iteration, prefer a specific Bun test file before the full suite.

- `bun run fallow` is the default repo signal pass: `fallow --production --skip health --skip dupes`, to avoid test and fixture noise.
- `bun run fallow:full` keeps the broader whole-repo pass available when the task is specifically about tests or fixtures.
- `bun run unused` runs `knip` plus production `fallow dead-code` when checking both unused-code tools together.

## Editing Notes

- Keep behavior-preserving refactors separate from rule behavior changes.
- Prefer editing the split helper modules directly instead of routing new work through `src/rules/shared/workflows.ts`.
- Avoid broad edits in `src/repository-diagnostics/imports.ts` and large fixture-heavy test files unless the task targets them.
- Preserve deterministic output ordering when changing registries or collectors.
- Do not change reporter output casually; small text changes can affect many assertions.
- Treat `ReportData.analysisWarnings` as internal telemetry, not ordered user-facing output. Test membership, not index position. Background prewarm work must not mutate report warnings.

## CodSpeed Benchmarks

`bench/analyze-repository.bench.ts` + `.github/workflows/codspeed.yml`。詳細は `docs/codspeed-benchmarks.md`。

## Publishing

手順は `docs/publishing.md`。承認なしに push / tag / publish しない。

- tag は1個だけ: `git push origin v<ver>`。`git push --tags` は禁止。
- 非対話: `GIT_EDITOR=false`、commit/tag は `-m` 必須。
- `package.json` と `bun.lock` は同じ commit に。

すべてのやり取り、計画、において、極端に簡潔にし、簡潔さのために文法を犠牲にすること。
tweet size以下を目指す

## Debugging

Collector/rule が発火しないときは `docs/debugging-repository-diagnostics.md`。
