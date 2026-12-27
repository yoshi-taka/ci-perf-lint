# `vcpkg-install-without-binary-cache`

Flags `vcpkg install` steps that run without a vcpkg binary cache source.

## Why it matters

Without a binary cache, vcpkg builds every port from source. GitHub-hosted runners start clean, so the same dependencies are rebuilt on every job and every run even when nothing changed. A binary cache turns those rebuilds into downloads keyed by the package ABI hash.

## What it flags

- `vcpkg install` (or `vcpkg.exe install`) in a job where:
  - the merged workflow, job and step environment does not set `VCPKG_BINARY_SOURCES`
  - the command does not pass `--binarysource` / `--x-binarysource`
  - no earlier enabled step writes a non-empty `VCPKG_BINARY_SOURCES` to `GITHUB_ENV` (bash/cmd `echo`/`printf`, PowerShell `$Env:GITHUB_ENV` redirection, or PowerShell `Out-File`/`Add-Content`/`Set-Content`)
  - no earlier enabled step restores a vcpkg cache (`actions/cache` with a `path` containing `vcpkg`, or a vcpkg setup action, including inlined local composite action steps)
- One finding per job, listing the affected steps
- Statically disabled steps are ignored, and cache or environment setup after the install does not help that install
- Printed or commented setup examples, `2>>` writes, and empty `VCPKG_BINARY_SOURCES=` values are not treated as configured cache evidence

## Suggested action

Set `VCPKG_BINARY_SOURCES` to a filesystem or NuGet-backed source and restore that path with `actions/cache` before `vcpkg install`, or use a vcpkg setup action that handles caching. A cache step after the install does not help that install.

## Verification

Compare the vcpkg step duration with a cold and a warm binary cache, and check the cache size and restore time.

## Compatibility notes

The rule reads visible shell text, environment entries, and prior step environment writes; it does not interpret the cache semantics of `VCPKG_BINARY_SOURCES` values beyond non-empty configuration. A cache configured inside an external action or script that does not mention vcpkg or write `GITHUB_ENV` visibly may be missed, so findings are worth a quick review rather than automatic deletion. `VCPKG_DEFAULT_BINARY_CACHE` alone is not treated as a persistent cache.
