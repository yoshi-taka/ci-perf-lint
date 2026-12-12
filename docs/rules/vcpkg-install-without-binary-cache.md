# `vcpkg-install-without-binary-cache`

Flags `vcpkg install` steps that run without a vcpkg binary cache source.

## Why it matters

Without a binary cache, vcpkg builds every port from source. GitHub-hosted runners start clean, so the same dependencies are rebuilt on every job and every run even when nothing changed. A binary cache turns those rebuilds into downloads keyed by the package ABI hash.

## What it flags

- `vcpkg install` (or `vcpkg.exe install`) in a job where:
  - the merged workflow, job and step environment does not set `VCPKG_BINARY_SOURCES`
  - the command does not pass `--binarysource`
  - no earlier step restores a vcpkg cache (`actions/cache` with a `path` containing `vcpkg`, or a vcpkg setup action)
- One finding per job, listing the affected steps
- Statically disabled steps are ignored

## Suggested action

Set `VCPKG_BINARY_SOURCES` to a filesystem or NuGet-backed source and restore that path with `actions/cache` before `vcpkg install`, or use a vcpkg setup action that handles caching. A cache step after the install does not help that install.

## Verification

Compare the vcpkg step duration with a cold and a warm binary cache, and check the cache size and restore time.

## Compatibility notes

The rule reads visible shell text and environment entries. A cache configured inside a script or composite action that does not mention vcpkg in its path may be missed, so findings are worth a quick review rather than automatic deletion.
