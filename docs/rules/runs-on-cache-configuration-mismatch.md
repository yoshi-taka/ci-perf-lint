# runs-on-cache-configuration-mismatch

Flags RunsOn Flex jobs that request `sticky_cache` paths the job cannot provide: no `sticky=` disk, or a container job. Reported as a warning in default strict mode.

## Why it matters

Sticky disks keep cache directories on a persistent EBS volume, and `runs-on/action` maps `sticky_cache` paths onto that disk. A declared `sticky_cache` without a `sticky=` label fails the action, and the action is not supported in `container:` jobs: it runs inside the container, where the disk and the `/runs-on` readiness markers do not exist, waits for `sticky_wait_timeout`, and then fails the step.

References:

- [Sticky disks](https://runs-on.com/docs/runners/capabilities/sticky-disks/)
- [`sticky` label](https://runs-on.com/docs/runners/labels/#sticky)

## What it flags

- A `runs-on/action@...` step with a non-empty `sticky_cache` input while the job label has no `sticky=` disk. A custom `runner=` definition can add the disk itself, so this case is skipped when a non-built-in runner name is referenced.
- A `runs-on/action@...` step with a non-empty `sticky_cache` input in a job with `container:`.

Not flagged:

- Fleet labels (`runs-on/fleet=...`), whose runner configuration lives in Terraform.
- Pool jobs (`pool=`), which take the pool runner's configuration.
- Runtime-dynamic labels such as `${{ inputs.runner }}` for the missing `sticky=` claim, because the expression can supply `sticky=` at run time. Container jobs are still flagged.

## Suggested action

Set a `sticky=` disk on the job for every `sticky_cache` path, or remove the paths, and keep sticky-disk steps out of container jobs. Keep cache keys and unrelated steps unchanged.

## Verification

Check the `Complete runner` cache summary and the job log for RunsOn cache warnings, then compare cache hits and job duration across warm runs. Confirm the job still runs on the intended image and instance shape.
