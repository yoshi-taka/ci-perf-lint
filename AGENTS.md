# Agent Guide

This repository is a Blood-only project: the CLI lives in `blood/` and ships as a standalone binary.

## Workflow

- Before commit: `bash scripts/check-blood.sh all` (`blood check --all-errors` + advice-gated `blood lint`).
- Tests: `cd blood && blood test`.
- Hooks: `bun install && bun run setup-hooks`; lefthook pre-commit runs the Blood check/lint gate; pre-push checks release tag versions.
- Release packaging: `blood/scripts/package-release.sh` (release + LTO + `--strip-blame`); verify with `blood/scripts/verify-release.sh`. See `blood/PACKAGING.md`.
- Docs site: `cd site && bun run build && bun run test`.

## Rules And Diagnostics

- Blood rule/conventions guide: `blood/AGENTS.md` and `blood/CONVENTIONS.md`.
- Rule explainers: `docs/rules/<rule-id>.md`; rule ids are in `blood/src/rule_id.blood`.
- Add or edit a rule in `blood/src/rules/` and mirror its explainer in `docs/rules/`; keep the site validator passing.

## Git

- NEVER push without asking. Ask before every push, commit, tag, or publish operation.
- Commit with explicit paths: `git commit -- <paths>`. Do not use `git add -A` or `git commit -a`.
- Use `bun` for scripts; do not use `python`.
- Keep responses extremely concise.
