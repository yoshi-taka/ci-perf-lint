# `node-modules-cache-with-npm-ci`

Flags GitHub Actions jobs that restore a `node_modules` cache and then run `npm ci`, which deletes `node_modules` before installing.

## What it flags

A job that has an `actions/cache` or `actions/cache/restore` step whose `path` includes `node_modules` before an unguarded `npm ci` or `npm clean-install` in the same job.

When the job also caches `~/.npm`, the finding is a suggestion to drop only the `node_modules` entry.

## When it stays silent

- `npm ci` is guarded by a `node_modules` existence check, such as `[ ! -d node_modules ] && npm ci`
- the `npm ci` step has an `if:` condition that references `cache-hit`
- the cache path does not include `node_modules` (for example, `~/.npm`)
- the job uses `npm install` instead of `npm ci`

## Why it matters

`npm ci` removes `node_modules` first so the installed tree matches the lockfile exactly. Any restored `node_modules` cache is discarded, while restoring and saving it still costs transfer time and cache quota.

## Suggested action

Cache the npm download cache instead and keep `npm ci`:

```yaml
- uses: actions/cache@v4
  with:
    path: ~/.npm
    key: npm-${{ runner.os }}-${{ hashFiles('package-lock.json') }}
- run: npm ci
```

Remove the `node_modules` cache, or keep it only with a guarded install. The CircleCI counterpart of this rule is `circleci-node-modules-cache-with-npm-ci`.

## Verification

Compare cache restore time plus install time before and after, and confirm the installed tree and dependency resolution are unchanged.
