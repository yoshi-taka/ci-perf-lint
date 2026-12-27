# missing-blood-cache

Recommends caching Blood's compiler cache/store in CI jobs that run `blood check`, `blood test`, or `blood build`.

## Why it matters

Blood 0.0.23 moved the compiler cache/store out of the toolchain directory. The toolchain cache (`~/.blood` or `D:\blood-toolchain`) restores only the executable; the compiler cache lives at `~/.cache/blood` on Linux/macOS (or `$BLOOD_CACHE_DIR`) and `%LOCALAPPDATA%\blood\cache` on Windows.

Without caching that compiler cache, every fresh runner re-checks/emits objects and rebuilds test/cohort artifacts from scratch. Caching the portable subpaths (`objs/` and `v1/pkgs/`) lets unchanged work be reused across runs while keeping archive size bounded.

## What it flags

A warning when a GitHub Actions job runs an enabled `blood check`, `blood test`, or `blood build` command (visible shell evidence) and no enabled cache step (`actions/cache`, `actions/cache/restore`, `actions/cache/save`, or `yoshi-taka/fast-cache-action`) covers the Blood compiler cache.

Recognized paths include `~/.cache/blood`, `$XDG_CACHE_HOME/blood`, `%LOCALAPPDATA%\blood\cache`, a `BLOOD_CACHE_DIR` path, or paths containing `blood-cache`/`.cache/blood`/`blood/cache`. Caching only `v1/ws` does not count. Disabled jobs/cache steps, reusable-workflow calls, and non-Blood commands (echo/comments/other tools) are skipped.

## Suggested action

Linux/macOS:

```yaml
- uses: yoshi-taka/fast-cache-action@v0.4.1
  with:
    path: |
      ~/.cache/blood/objs
      ~/.cache/blood/v1/pkgs
    key: blood-cache-${{ runner.os }}-${{ runner.arch }}-${{ env.BLOOD_VERSION }}-${{ hashFiles('blood/package.lock') }}-${{ github.sha }}
    restore-keys: |
      blood-cache-${{ runner.os }}-${{ runner.arch }}-${{ env.BLOOD_VERSION }}-${{ hashFiles('blood/package.lock') }}-
      blood-cache-${{ runner.os }}-${{ runner.arch }}-${{ env.BLOOD_VERSION }}-
```

Windows: set `BLOOD_CACHE_DIR: D:\blood-cache` and cache only `D:\blood-cache\objs` and `D:\blood-cache\v1\pkgs`.

Avoid caching the whole cache directory or `v1/ws`: on fresh Windows runners the workspace key includes the checkout path FileId, so the restored workspace store is reset. Keep the toolchain cache separate, include OS/arch, Blood version, and lock/source hash in the key, and optionally run `blood cache prune --max-gb` to cap cache size.

## Verification

Compare `blood check`/`test`/`build` wall time on a cold vs restored cache on the same runner, and measure cache restore/save duration and archive size. Verify that changed sources still rebuild affected objects/tests.
