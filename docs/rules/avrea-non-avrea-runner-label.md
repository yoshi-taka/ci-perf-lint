# avrea-non-avrea-runner-label

An Avrea CI job that keeps a GitHub-hosted, self-hosted, or runner-group label fails before a VM starts.

## Why it matters

Every static `runs-on` value in `.avrea/workflows/` must resolve to an Avrea Linux, macOS, or Windows runner label. GitHub-hosted labels such as `ubuntu-latest` and runner-group objects have no Avrea equivalent. The failure happens during workflow validation, so no job log is produced.

## What it flags

A job in `.avrea/workflows/` whose static runner labels are not Avrea labels, including labels inside a matrix. Expressions and unknown matrix axes are left to runtime instead of being guessed.

## Suggested action

Replace the label with an Avrea runner that matches the job's operating system, architecture, and capacity. Use a pinned image label when the job must stay stable across runner-image rollouts.

## Verification

Start an Avrea CI run and confirm the job leaves the queue and starts on the intended runner.
