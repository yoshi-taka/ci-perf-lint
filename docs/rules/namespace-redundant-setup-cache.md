# namespace-redundant-setup-cache

Flags setup actions and `actions/cache` saves that duplicate a Namespace cache volume because the cache family or path overlaps. Reported as a suggestion in exploratory mode.

## Why it matters

Namespace Cache Volumes are mounted by `namespacelabs/nscloud-cache-action` and
persist dependency paths across runs. When a setup action keeps GitHub's built-in
cache for the same family, or `actions/cache` saves a path the Namespace cache
already mounts, the job pays for a second upload/download and spends shared
Actions cache quota without gaining reuse. Namespace documents disabling the
built-in cache after enabling Cache Volumes.

References:

- [Namespace: Skip GitHub's action cache](https://namespace.so/docs/solutions/github-actions/caching/index.md)
- [Namespace: nscloud-cache-action reference](https://namespace.so/docs/reference/github-actions/nscloud-cache-action.md)

## What it flags

A job on a static Namespace runner that contains a `namespacelabs/nscloud-cache-action`
step **and** one of:

- a setup action before that step whose built-in cache covers a family named in
  the Namespace action's `cache:` input, or
- an `actions/cache` or `actions/cache/save` step whose `path:` overlaps a `path:`
  of the Namespace cache action.

Findings consolidate to one per job. Family matching covers `actions/setup-node`
(`npm` / `pnpm` / `yarn`, including an explicit `cache:`), `actions/setup-go`,
`actions/setup-python` (`cache: pip` and friends), `actions/setup-java`
(`cache: gradle` and friends), `ruby/setup-ruby` (`bundler-cache`), and
`pnpm/action-setup` versions that declare a cache input. A Namespace preset such
as `cache: go`, `cache: npm` or `cache: gradle` is matched to the corresponding
family. Path matching uses normalized explicit `path:` values only.

Not flagged:

- A setup action whose built-in cache is literally disabled: Node
  `package-manager-cache: false` or `cache: ""` / `false`; Go/Python/Java/.NET
  `cache: false` or `""`; Ruby `bundler-cache: false`.
- A built-in cache for a family the Namespace action does not cache. A job is
  **not** reported merely for using a Namespace runner, and a `cache: rust`
  Namespace action does not overlap `actions/setup-node cache: npm`.
- `actions/cache/restore` (never saves), an `actions/cache` path with no explicit
  Namespace `path:` to compare, or unrelated paths.
- `oven-sh/setup-bun`, which has no built-in dependency cache.
- Reusable-workflow jobs, expression-based runner labels, and non-Namespace runners.

A `cache:` input containing an expression is reported when a family can still be
read from the setup action. Some repositories gate it on the runner provider;
the workflow cannot resolve that, so these cases may be false positives on
Namespace runs. The advice keeps non-Namespace paths intact.

## Suggested action

Disable only the redundant built-in cache input or remove only the overlapping
`actions/cache` save. Keep version inputs, the Namespace cache action, other
cache families and paths, image publication and non-Namespace runner paths
untouched.

## Verification

Compare cache restore/save time, hit behavior and job duration before and after.
Confirm the Namespace cache still restores the same dependencies, publication
and required checks are unchanged, and non-Namespace runners still restore their
own cache.

## What the scanner does

Only literal disabled inputs and explicit namespace cache presets/paths are
resolved. Expression-based runner labels are left alone. The rule replaces
`namespace-toolchain-cache-duplication` and also covers overlapping manual
`actions/cache` saves.
