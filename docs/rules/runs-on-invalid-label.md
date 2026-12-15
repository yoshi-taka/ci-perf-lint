# runs-on-invalid-label

Flags RunsOn jobs whose `runs-on` labels a RunsOn stack refuses: unknown labels, a label repeated, or `pool` combined with `fleet`. Reported as a warning in default strict mode.

## Why it matters

Since RunsOn v3.8, Flex gives no runner to a job whose `runs-on:` labels break its label rules. The job stays queued in GitHub instead of failing, and the RunsOn application log reports `Rejecting job with disallowed or mismatched RunsOn labels`. A label that only made a job unique, such as `index=0`, or a leftover `self-hosted` or `linux` token, is enough to stop the job.

References:

- [Label rules](https://runs-on.com/docs/runners/labels/#label-rules)
- [Upgrade to v3.8](https://runs-on.com/docs/maintenance/v3-8-upgrade/)

## What it flags

- A token RunsOn does not document, such as `self-hosted`, `linux`, `ubuntu-latest` or a custom `tag=`.
- The same label key more than once, for example two `family=` entries.
- `pool=` and `fleet=` in the same job.

Not flagged:

- Bare expressions such as `${{ matrix.runner }}`, which may expand to any label.
- Non-RunsOn jobs, jobs without a `runs-on` routing key, and runner-group objects.

## Suggested action

Use only documented RunsOn labels, each once, and target either a pool or a fleet. To make a label unique, add a suffix to the run ID, for example `runs-on=${{ github.run_id }}-${{ matrix.shard }}`, instead of adding a custom label.

## Verification

Re-run the job and confirm that a runner is assigned. The RunsOn application log should no longer contain a `Rejecting job with disallowed or mismatched RunsOn labels` line for it.
