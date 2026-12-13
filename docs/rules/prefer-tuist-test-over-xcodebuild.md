# prefer-tuist-test-over-xcodebuild

Flags jobs that generate a Tuist workspace and then run `xcodebuild test` on it, where `tuist test` would add selective testing and test insights.

## Why it matters

A raw `xcodebuild test` runs the full test plan every time. Tuist's test command adds selective testing, which can skip test targets whose hash already passed or whose code a change did not touch, and reports test results to Test Insights. On a large test suite, the tests skipped by selective testing usually outweigh the extra project generation cost, but the tradeoff depends on the project.

## What it flags

A job is flagged only when the same job shows that the tested project is Tuist-generated:

- an earlier step in the job invokes `tuist generate` (runner labels, `tuist/` setup actions, and generation in another job are not enough)
- the generated directory contains the test target directory, derived from `working-directory`, `tuist generate --path`, and `xcodebuild -workspace`/`-project`
- the step invokes `xcodebuild` with a `test` action, or `mise exec -- xcodebuild test`
- the job does not already invoke `tuist test` or `tuist xcodebuild test`

One finding is emitted per job, listing every offending step. The rule does not flag `xcodebuild test-without-building`, plain builds, printed commands, tests that run before generation, or jobs whose only Tuist evidence is a runner label, setup action, or generation elsewhere.

## Suggested action

Replace `xcodebuild test` with `tuist test`. Pass xcodebuild-specific flags after `--` and keep the same scheme, destination, configuration, test selection, and result bundle paths.

## Verification

Compare test wall-clock time and the number of executed tests on the same commit before and after, including project generation time and cache hits. Confirm that the same tests are selected and that failures still reproduce.

## What the scanner does

It uses shared shell extraction, so `echo`, `printf`, comments, and display text do not count as execution. `mise exec`/`mise x` prefixes are unwrapped before classifying the command.
