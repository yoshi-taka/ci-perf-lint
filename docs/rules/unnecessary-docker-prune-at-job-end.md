# `unnecessary-docker-prune-at-job-end`

Flags a GitHub-hosted job whose last effective step prunes Docker images, containers or build cache.

## Why it matters

GitHub-hosted runners are discarded after the job. A prune at the very end of the job frees disk that nothing will use again, so it only adds its own runtime. A prune before a build can still be useful, because it frees space for the build.

## What it flags

- A `docker system|builder|image|container|volume prune` command in the last step that is not statically disabled
- Only jobs whose `runs-on` resolves to a standard GitHub-hosted runner; self-hosted and third-party runner labels are skipped
- Reusable-workflow jobs are skipped

## Suggested action

Remove the trailing prune on ephemeral hosted runners. Keep cleanup only for self-hosted or persistent runners where the disk is reused, and keep pre-build prunes that free space.

## Verification

Compare total job duration before and after removing the trailing prune. Build and test step times should be unchanged.

## Compatibility notes

If the prune is followed by another step, even one with `always()`, the rule does not fire. On persistent runners the cleanup is legitimate, so the rule only applies to standard hosted runner labels.
