# avrea-duplicate-deploy-workflow

A copied Avrea CI deploy workflow can run alongside its GitHub Actions original, deploying or publishing twice from the same push.

## Why it matters

GitHub Actions and Avrea CI schedule runs independently. Concurrency groups with identical names do not coordinate across the two systems. Copying a workflow to `.avrea/workflows/` for comparison is safe for build and test jobs, but deployment, release, and publish work can execute twice.

## What it flags

An `.avrea/workflows/` workflow whose filename has a counterpart in `.github/workflows/` and where both copies contain deploy or publish evidence, such as a release action, `docker push`, `npm publish`, `kubectl apply`, or `terraform apply`.

## Suggested action

During migration, keep deployment and publishing active in only one system. Disable the other copy or narrow its trigger while preserving build and test coverage.

## Verification

Trigger the shared event and confirm only one system deploys or publishes, with no duplicate release or deployment.
