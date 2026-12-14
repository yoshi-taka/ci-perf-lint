# `cache-hit-compared-to-false`

Flags `if:` conditions that compare a `cache-hit` output with the unquoted Boolean `false`, which can never be equal to the string output.

## What it flags

Job-level or step-level conditions containing `steps.<id>.outputs.cache-hit` or `needs.<job>.outputs.cache-hit` compared with the unquoted Boolean `false` using `==` or `!=`.

## Why it matters

`actions/cache` and the setup actions expose `cache-hit` as a string: `'true'`, `'false'`, or an empty string when the output is unset. GitHub expressions do not coerce between string and Boolean, so `cache-hit == false` is never true even when the cache missed, and `cache-hit != false` is always true.

The quoted forms are legitimate: setup actions report `'false'` on a miss, and `actions/cache` reports `'false'` for a restore-keys partial hit. Only the unquoted Boolean is a type error.

## Suggested action

Quote the value, or use the exact string comparison that expresses the intent:

```yaml
- if: steps.cache.outputs.cache-hit != 'true' # run on a miss
  run: npm ci

- if: steps.cache.outputs.cache-hit == 'false' # partial restore or miss
  run: echo "cache was not an exact hit"
```

## Verification

Check the guarded step on a cache miss and on a hit: it should run only in the intended case. Compare the step duration and the cache-hit value in the logs.

## Limits

Only visible `if:` expressions on jobs and steps are checked. Conditions hidden in composite actions, reusable workflows or shell scripts are not evaluated.
