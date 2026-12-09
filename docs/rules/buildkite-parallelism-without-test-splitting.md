# `buildkite-parallelism-without-test-splitting`

Flags Buildkite steps that use `parallelism` without a visible test splitter.

## What it flags

A Buildkite step with `parallelism: N` (N >= 2) whose command text, traced repository scripts, or plugin configuration never references:

- `BUILDKITE_PARALLEL_JOB` or `BUILDKITE_PARALLEL_JOB_COUNT`
- a common splitter such as `bktec`, `knapsack`, `--shard`, `--splits`, `parallel_tests` or `circleci tests split`
- a plugin whose name suggests splitting or test distribution

When the command is an opaque script that cannot be traced, the finding is a suggestion with low confidence.

## Why it matters

Buildkite starts N identical agents for a parallel step. Without a split signal every agent runs the full command, so agent cost multiplies by N while wall-clock time and coverage do not improve.

## Suggested action

Remove `parallelism`, or divide the work explicitly:

```yaml
- label: tests
  parallelism: 4
  command: |
    npx jest --shard=$((BUILDKITE_PARALLEL_JOB + 1))/$BUILDKITE_PARALLEL_JOB_COUNT
```

Duration-based splitters and `bktec` are better when test times vary.

## Verification

Compare total agent minutes, wall-clock time and the merged test report before and after. Every test should run exactly once across the shards.

## Limits

Dynamically generated pipelines are not analyzed. Splitting performed inside an untraceable script is downgraded rather than proven absent, and a plugin whose name does not look like a splitter may still split work.
