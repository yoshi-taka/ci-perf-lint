# `docker-cache-export-without-import`

Flags Docker builds that export a GHA cache scope that no build in the same workflow imports.

## What it flags

A `docker/build-push-action` or `useblacksmith/build-push-action` step with `cache-to: type=gha` whose scope (default `buildkit`) and backend namespace have no matching `cache-from: type=gha` entry anywhere in the workflow. Imports in another job count.

## Why it matters

`cache-to` uploads the selected layers after every build. Without a matching `cache-from`, the workflow never reads them back: the build pays the upload time and cache storage on each run without ever getting a hit.

## Suggested action

Match the import to the export:

```yaml
- uses: docker/build-push-action@v6
  with:
    cache-from: type=gha,scope=app
    cache-to: type=gha,scope=app,mode=max
```

Remove `cache-to` instead if the cache is only meant for another workflow.

No automatic edit is offered when `cache-to` sets `repository`, `url`, `url_v2` or `version`: a partial copy of those fields would leave the warning in place, and `repository` is export-only. Match the import manually.

## Verification

Compare build time and uploaded cache bytes with and without the export. An unmatched export shows upload volume but no restored layers in the build logs.

## Limits

Only literal `type=gha` values on the two build actions are compared. Dynamic scopes, `docker buildx` shell commands, bake files and caches consumed by a different workflow are not resolved; a cache exported here may still be imported elsewhere.
