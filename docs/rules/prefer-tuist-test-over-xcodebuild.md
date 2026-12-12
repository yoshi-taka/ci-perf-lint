# prefer-tuist-test-over-xcodebuild

Flags jobs that run `xcodebuild test` in a workflow that already uses Tuist, where `tuist test` would add selective testing and test insights.

## Why it matters

A raw `xcodebuild test` runs the full test plan every time. Tuist's test command adds selective testing, which can skip test targets whose hash already passed or whose code a change did not touch, and reports test results to Test Insights. On a large test suite, the tests skipped by selective testing usually outweigh the extra project generation cost, but the tradeoff depends on the project.

## What it flags

The workflow must show Tuist evidence in at least one job: a `tuist` command other than `version`/`help`, a `tuist/` action, or a `tuist-*` runner label. Then a job is flagged when it:

- invokes `xcodebuild` with a `test` action, or `mise exec -- xcodebuild test`
- does not already invoke `tuist test` or `tuist xcodebuild test` in the same job

One finding is emitted per job, listing every offending step. The rule does not flag `xcodebuild test-without-building`, plain builds, printed commands, or workflows without Tuist evidence.

## Suggested action

Replace `xcodebuild test` with `tuist test`. Pass xcodebuild-specific flags after `--` and keep the same scheme, destination, configuration, test selection, and result bundle paths.

## Verification

Compare test wall-clock time and the number of executed tests on the same commit before and after, including project generation time and cache hits. Confirm that the same tests are selected and that failures still reproduce.

## What the scanner does

It uses shared shell extraction, so `echo`, `printf`, comments, and display text do not count as execution. `mise exec`/`mise x` prefixes are unwrapped before classifying the command.
