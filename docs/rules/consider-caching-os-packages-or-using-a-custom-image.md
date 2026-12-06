# consider-caching-os-packages-or-using-a-custom-image

APT installs use shared shell command extraction. Heavy-package evidence comes only from visible package arguments, not comments, output, option values or following commands. The existing severity-count estimate is retained on each parsed invocation and capped at its extracted package count; this migration does not recalibrate scoring for real installs. Recognized global/install options and sudo environment assignments are supported; unknown options and simulated installs are conservatively skipped.

Flags jobs that repeatedly install OS packages at runtime without visible package caching or a prebuilt image strategy.

Avrea runners serve apt, apk, and dnf downloads through the colocated package cache, so this rule does not fire on Avrea runner labels. Adding a package-archive cache there duplicates the provider cache.

## Why it matters

Repeated `apt` or `apt-get install` work can become a noticeable CI tax, especially on heavier build, test, release, or packaging jobs. For some jobs, caching package archives helps. For others, a custom or prebuilt image is the cleaner long-term fix.

This rule intentionally does not force a single solution. It points to two common paths:

- cache OS package artifacts when that reduces repeated install time
- move the dependency set into a custom or prebuilt image when the same packages are needed every run

The rule can escalate to `warning` when the package set looks heavy and the job itself appears heavy.

## Suggested fix

If this install path is slow enough to matter, measure both options:

- package-archive caching
- custom or prebuilt image

For repeated APT package sets on hosted Ubuntu, `awalsh128/cache-apt-pkgs-action@v1` is one concrete package-cache option. Prefer a custom or prebuilt image when the same heavy package set is required on most runs or package installation scripts make cache restore brittle.

On CircleCI, the rule scans visible job commands and treats apt cache steps (`save_cache`/`restore_cache` with apt paths or keys) as coverage. A dedicated internal image is usually preferable when the same package set repeats across jobs.

Keep the change only if total job time improves.

## Measurement hint

Compare:

- package-install wall-clock time
- cache restore/save time, if added
- image pull/build overhead, if changed
- total job duration
