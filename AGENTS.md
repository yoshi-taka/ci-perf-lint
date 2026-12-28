# Agent Guide

This repository is a Blood-only project: the CLI package is at the repository root (`package.blood`, `main.blood`, `src/`) and ships as a standalone binary.

## Workflow

- Before commit: `bash scripts/check-blood.sh all` (`blood check --all-errors` + advice-gated `blood lint`).
- Tests: `blood test` from the repository root.
- Hooks: `bun install && bun run setup-hooks`; lefthook pre-commit runs the Blood check/lint gate; pre-push checks release tag versions.
- Release packaging: `scripts/package-release.sh` (release + LTO + `--strip-blame`); verify with `scripts/verify-release.sh`. npm package staging: `scripts/package-npm.sh`; publish workflow: `.github/workflows/publish.yml`. See `PACKAGING.md` and `docs/publishing.md`.
- Version sync: `node scripts/release-version.mjs get|set <version>` keeps `src/cli.blood`, the SARIF tool version, and the SARIF test in sync.
- Docs site: `cd site && bun run build && bun run test`.
- Blood-native finite formal checks: `src/formal_models_tests.blood` (Lean/Alloy/TLA+/Z3 reference models live in `formal/`).

## Rules And Diagnostics

- Blood conventions guide: `CONVENTIONS.md`.
- Rule explainers: `docs/rules/<rule-id>.md`; rule ids are in `src/rule_id.blood`.
- Add or edit a rule in `src/rules/` and mirror its explainer in `docs/rules/`; keep the site validator passing.

## Git

- NEVER push without asking. Ask before every push, commit, tag, or publish operation.
- Commit with explicit paths: `git commit -- <paths>`. Do not use `git add -A` or `git commit -a`.
- Use `bun` for scripts; do not use `python`.
- Keep responses extremely concise.
