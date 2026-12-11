# `consider-nodiscard-for-heavy-deletion`

Flags jobs on GitHub-hosted Ubuntu runners that delete large caches or build output without first disabling filesystem discard.

## Why it matters

GitHub mounts the runner filesystem with `discard`, so deleting a file sends a TRIM request to the disk. A runner is thrown away after the job, so TRIM has no value there. On network-backed runner disks, handling each TRIM is slow: deleting 100,000 small files took 13.2 s with discard and 1.3 s without on Azure x64, and `docker system prune` dropped from 6–14 s to 2–3.5 s. The same `ubuntu-*` label can be placed on Azure or AWS hardware, so the cost varies between runs of the same workflow.

## What it flags

One finding per job on a standard GitHub-hosted Ubuntu runner (`ubuntu-*`), when a step does heavy deletion and no earlier step configures `nodiscard`:

- disk-freeing actions such as `free-disk-space` or `maximize-build-space`
- `rm -rf` of large paths such as `node_modules`, `hostedtoolcache`, package-manager caches or build caches
- `docker system|builder|image|volume|container prune`
- cache cleanup such as `npm cache clean`, `pnpm store prune`, `pip cache purge`, `go clean -cache`, `cargo clean` or `apt-get clean`

The finding lists the affected steps. Jobs that use a container, run on macOS or Windows, or target self-hosted or third-party runners are skipped.

## Suggested action

Run `lockyer-labs/github-actions-hacks/nodiscard` (or `mount -o remount,nodiscard <mount>`) at the start of the job, before the deletion steps. If the runner is self-hosted with a local disk, or the deletion is small, the setting is not worth it.

## Verification

Compare the deletion steps' wall-clock time and total job duration before and after disabling discard. Expect little or no change on local-NVMe runners and the largest change on network-disk runners, so measure on several runs.

## Compatibility notes

The remount needs `sudo`, so it only applies to Linux runners where the runner user has passwordless sudo. The action is a no-op on macOS and Windows. Disabling discard does not affect how fast files are written, only how fast they are deleted, so builds and tests that delete little see no difference.
