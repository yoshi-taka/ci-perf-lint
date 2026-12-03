# github-macos-concurrency-bottleneck

Flags a job whose matrix can expand to more than five macOS jobs on GitHub-hosted runners. Reported as a suggestion in exploratory mode.

## Why it matters

GitHub documents a maximum of five concurrent macOS jobs on Free, Pro and Team
plans, shared across standard and larger runners. A matrix that expands to more
macOS legs queues them behind that ceiling, so total wall-clock time grows in
rounds instead of in parallel. Larger runners do not raise the macOS limit, and
GitHub Support is the only way to raise it. Adding `max-parallel: 5` prevents
one workflow from consuming the whole account allowance and makes the queueing
explicit.

References:

- [GitHub Actions limits: job concurrency](https://docs.github.com/en/actions/reference/limits#job-concurrency-limits-for-github-hosted-runners)
- [GitHub Actions matrix: max-parallel](https://docs.github.com/en/actions/using-jobs/using-a-matrix-for-your-jobs#defining-the-maximum-number-of-concurrent-jobs)

## What it flags

A job whose matrix expands to more than five legs on a GitHub-hosted macOS
runner label (`macos-latest`, `macos-13`, `macos-14`, `macos-15`, `macos-26`
and their variants), when `max-parallel` is absent or greater than five.

Both literal `runs-on` labels and `${{ matrix.* }}` values are expanded. The
matrix product, `include` additions and `exclude` removals are taken into
account.

## Suggested action

Add `max-parallel: 5`, reduce the macOS matrix, split the work, or move sustained
macOS load to a self-hosted runner pool. Keep test coverage and required checks
unchanged.

## Verification

Compare queue time and total wall-clock time with and without `max-parallel`.
Confirm required checks still pass and that the matrix still covers the intended
versions and platforms.

## What the scanner does

The matrix is expanded statically from literal values only. Expression-based
matrix values and self-hosted runner labels are left alone. `include` entries are
expanded with GitHub's rules: an entry is added to every base combination it does
not overwrite. Entries matching the same base accumulate into one job; later
entries may overwrite values added only by earlier includes, but not original
axis values. An entry that conflicts with all bases becomes a standalone
combination and is not merged with later includes. An include-only matrix creates
one job per entry. The plan (Free/Pro/Team/Enterprise) is not visible to the
scanner; the advice assumes the documented five-job macOS ceiling for non-Enterprise
plans.
