# prefer-fast-cache-action

Recommends replacing `actions/cache` steps with the streaming Fast Cache Action while preserving cache behavior.

## Why it matters

`actions/cache` and its restore/save sub-actions remain the standard cache path, but their archive download, extraction and upload can dominate cache step latency. Fast Cache Action is a streaming replacement with the same `with:` options and outputs as `actions/cache@v6.1.0`, including `/restore` and `/save`. Its published benchmarks report shorter cache restore times in real repositories, though the actual gain depends on archive size, cache state, runner and workload.

## What it flags

Enabled steps using `actions/cache`, `actions/cache/restore` or `actions/cache/save` in a job that does not already use `yoshi-taka/fast-cache-action`. One warning is emitted per job, listing the affected action references.

The rule respects `cache-mode`: when a step cannot run under the effective restore/save mode, it is not counted. Statically disabled jobs and steps are skipped.

## Suggested action

Consider replacing the flagged steps with `yoshi-taka/fast-cache-action` (or its `/restore` and `/save` sub-actions), keeping the same `path`, `key`, `restore-keys`, `cache-hit` conditions and outputs. Pin a reviewed release and check that the runner platform is supported and that existing cache entries remain compatible. Do not change cache keys or paths as part of the migration.

## Verification

Compare restore/save duration and total job time before and after with the same keys, paths, runner and cache state. Confirm `cache-hit`, primary/matched key outputs and restored files match the previous behavior on each runner platform you use.

## What the scanner does

The rule inspects visible `uses:` references in GitHub Actions workflows. It does not inspect cache steps hidden inside composite actions or reusable workflows, and it does not prove that Fast Cache Action is compatible with a repository's cache layout or platform requirements.
