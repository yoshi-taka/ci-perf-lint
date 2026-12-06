# avrea-workflow-run-unmatched

An Avrea CI `workflow_run` workflow can wait for a workflow that only exists in GitHub Actions, so the dependent workflow never starts.

## Why it matters

`workflow_run` in `.avrea/workflows/` is triggered only by Avrea CI runs in the same repository. GitHub Actions runs do not trigger it. During migration, the upstream workflow is often still in `.github/workflows/`, especially when it needs unsupported events or a writable GitHub token.

## What it flags

A workflow in `.avrea/workflows/` whose `workflow_run.workflows` name or path does not match another Avrea CI workflow.

## Suggested action

Copy the upstream workflow to `.avrea/workflows/` and match its `name` or path, or keep the whole chained workflow on GitHub Actions. Move chained workflows together rather than one at a time.

## Verification

Complete the upstream workflow and confirm the dependent Avrea CI workflow starts with the expected branch and event filters.
