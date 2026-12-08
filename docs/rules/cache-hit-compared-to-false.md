# `cache-hit-compared-to-false`

Flags `if:` conditions that compare a `cache-hit` output with `false`, which can never take the intended branch.

## What it flags

Job-level or step-level conditions containing `steps.<id>.outputs.cache-hit` or `needs.<job>.outputs.cache-hit` compared with `'false'`, `"false"` or the Boolean `false`, using `==` or `!=`.

## Why it matters

`actions/cache` and the setup actions set `cache-hit` to `'true'` on an exact hit and to an **empty string** on a miss. There is no `'false'` value.

- `cache-hit == 'false'` is never true, so the guarded step never runs.
- `cache-hit != 'false'` is always true, so the guarded step always runs.

Either form defeats the intended skip or save logic.

## Suggested action

Use the actual domain:

```yaml
- if: steps.cache.outputs.cache-hit != 'true' # run on a miss
  run: npm ci

- if: steps.cache.outputs.cache-hit == 'true' # run on a hit
  run: echo "cache reused"
```

## Verification

Check the guarded step on a cache miss and on a hit: it should run only in the intended case. Compare the step duration and the cache-hit value in the logs.

## Limits

Only visible `if:` expressions on jobs and steps are checked. Conditions hidden in composite actions, reusable workflows or shell scripts are not evaluated.
