# runs-on-label-not-unique

Flags a RunsOn matrix job whose entries all request the same `runs-on` label. Reported as a warning in default strict mode.

## Why it matters

GitHub matches self-hosted runners by label. RunsOn launches a runner per job, but `github.run_id` is the same for every matrix entry, so entries that request the same label are interchangeable from GitHub's point of view. A runner launched for one entry can be assigned to another, and the first entry waits for a replacement launch, which adds queue time and wasted provisioning.

RunsOn recommends including a matrix value or the job index in the run ID:

- [Matrix jobs](https://runs-on.com/docs/runners/labels/#matrix-jobs)
- [Runner stealing](https://runs-on.com/docs/maintenance/troubleshooting/#runner-stealing)
- [Single string vs array syntax](https://runs-on.com/docs/runners/labels/#single-string-vs-array-syntax)

## What it flags

A GitHub Actions matrix job on a RunsOn Flex runner whose `runs-on` value contains no `matrix.*` (including `matrix['shard']`), `strategy.job-index` or `strategy.job_index` reference. A matrix that statically has one combination, including an include-only single leg, and a matrix with `max-parallel: 1` are not flagged.

Not flagged:

- Fleet labels (`runs-on/fleet=...`), which GitHub scale sets route instead of matching raw labels.
- Reusable workflow jobs.
- Labels that already vary per matrix entry, including through a matrix value in a separate array entry.

## Suggested action

Append a value unique to each entry to the run ID, for example
`runs-on=${{ github.run_id }}-${{ matrix.function }}` or
`runs-on=${{ github.run_id }}-${{ strategy.job-index }}`. Keep the runner shape
and all other constraints unchanged.

## Verification

Compare queue time and the number of replacement runner launches for the workflow before and after the change. Confirm in the job log that each job still resolves the same instance family, image and extras.
