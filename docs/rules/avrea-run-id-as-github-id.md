# avrea-run-id-as-github-id

An Avrea CI workflow that builds a GitHub Actions run URL or GitHub CLI command from `github.run_id` points at the wrong system.

## Why it matters

Avrea CI has its own run IDs. `github.run_id` is not a numeric GitHub Actions run ID, and `github.run_number` restarts each workflow's Avrea CI runs from 1. Links, API calls, and `gh run` commands that assume GitHub's identifiers fail or resolve to an unrelated run.

## What it flags

A workflow in `.avrea/workflows/` that places `github.run_id` or `GITHUB_RUN_ID` in an `actions/runs/` URL, a GitHub API run URL, or a `gh run view`, `watch`, `download`, `rerun`, or `cancel` command.

## Suggested action

Use the Avrea run URL or console for Avrea CI runs. When a GitHub run identity is required, obtain it from the GitHub event or API instead of assuming `github.run_id` is a GitHub Actions ID.

## Verification

Run the workflow and confirm the produced link or CLI command resolves to the intended run in the correct system.
