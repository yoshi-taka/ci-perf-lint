# avrea-docker-cache-url-v2

A Docker build on an Avrea runner can use the GitHub Actions cache backend without the Avrea cache URL, so layers are not restored from the colocated cache.

## Why it matters

BuildKit's `type=gha` backend talks to GitHub's cache service by default. On Avrea runners it must be redirected with `url_v2=https://cache.avrea.com/`. Without that input, Linux amd64 builds fall back to the slower upstream cache and Linux ARM builds fail.

## What it flags

A `docker/build-push-action` or `docker/bake-action` step on an Avrea runner with a literal `type=gha` entry in `cache-from` or `cache-to` but no `url_v2`.

## Suggested action

Add `url_v2=https://cache.avrea.com/` to every `type=gha` cache input. Keep `mode=max` for multi-stage builds and use `scope=` to separate independent Dockerfiles or matrix legs.

## Verification

Run the same build twice and confirm the second run restores layers from the Avrea cache with the expected hit rate and wall-clock time.
