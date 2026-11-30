# namespace-build-gha-cache-export

Flags literal `type=gha` cache exports from Docker builds on Namespace runners, where Remote Builders already persist the layer cache. Reported as a warning in default strict mode.

## Why it matters

Namespace Remote Builders keep layer cache across builds. A `type=gha` export
adds cache preparation and remote transfer on every build without adding reuse
that the runner does not already provide. On `pull_request` runs the exported
entry is scoped to that PR, so it spends upload time and shared cache quota
while evicting branch-scoped entries that push builds restore from. A registry
cache can still be intentional when another builder or workflow consumes it.

References:

- [Namespace: Optimizing Docker build performance](https://namespace.so/docs/solutions/github-actions/docker-builds.md)
- [Namespace: Caching in GitHub Actions](https://namespace.so/docs/solutions/github-actions/caching/index.md)

## What it flags

A job on a static Namespace runner (`namespace-profile-*` or an
`nscloud-{ubuntu,windows,macos}-*` machine label) with a literal `type=gha`
backend in `cache-from` or `cache-to` on:

- `docker/build-push-action@` or `docker/bake-action@`, or
- a command-position `docker build` or `docker buildx build` with
  `--cache-from` / `--cache-to` (space or `=` form).

The backend token must be literal. A dynamic `scope=` beside a literal
`type=gha` still fires because the backend is resolved. Findings consolidate to
one per job.

Not flagged:

- `type=registry`, `type=local`, `type=inline`, a fully dynamic value, or an
  expression whose `type=` backend is not literal.
- `nscloud-no-remote-builders` or `nscloud-in-runner-builder` jobs, and jobs
  with a `docker buildx use default` step; these intentionally use a local
  builder where a GHA export may be wanted.
- Conditional writes (for example `cache-to` only on branch pushes), registry
  caches retained for consumers outside Namespace, reusable-workflow jobs,
  expression-based runner labels, companion labels without a machine/profile
  label, printed or commented commands, and non-Namespace runners.

## Suggested action

Remove only the literal `type=gha` entries from the affected Docker build steps.
Keep conditional writes, a registry cache consumed elsewhere, image tags,
platforms, push settings and other steps unchanged. Keep an unguarded PR export
only when same-PR layer reuse measurably outweighs the upload and quota cost.

## Verification

Rebuild after warm runs and compare build duration, cache-hit output and export
time. Confirm that image publication, required checks and any external cache
consumers still behave the same.

## What the scanner does

Action inputs and shell arguments are parsed as literal configuration. Echoed
examples, comments and expressions are not treated as builds. A dynamic `scope=`
parameter is ignored because it does not change the backend. The rule stays in
sync with `docker-build-without-layer-cache`, which excludes persistent remote
builders so the two rules never recommend opposite cache changes.
