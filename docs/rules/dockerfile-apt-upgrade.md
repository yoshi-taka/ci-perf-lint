# `dockerfile-apt-upgrade`

Flags Dockerfile instructions that run `apt upgrade`, `apt-get upgrade`, `dist-upgrade` or `full-upgrade` during the image build.

## What it flags

`RUN` instructions (including `ONBUILD RUN`) that execute a real apt upgrade. Simulation and help modes such as `-s`, `--simulate` or `--dry-run` are ignored, as are option values that only look like package actions.

## Why it matters

Upgrading every package inside the build:

- re-downloads and rewrites layers on top of the base image, so the build is slower and the image larger
- makes the build non-reproducible: the result depends on the mirror state at build time, not on the pinned base image
- invalidates every later layer when any upgraded package changes
- can silently break the base image's tested package set

## Suggested action

Remove the upgrade and rebuild from an updated base image:

```dockerfile
FROM debian:bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*
```

If specific packages need newer versions, pin the base image digest or install the packages explicitly.

## Verification

Compare build time, layer size and cache hit rate before and after removing the upgrade, and confirm the updated base image carries the needed fixes.
