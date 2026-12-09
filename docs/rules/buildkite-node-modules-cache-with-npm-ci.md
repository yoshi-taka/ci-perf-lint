# `buildkite-node-modules-cache-with-npm-ci`

Flags Buildkite steps whose cache plugin restores `node_modules` in the same step that runs an unguarded `npm ci`, which deletes `node_modules` before installing.

Reported as a warning in strict mode.

## What it flags

A step with a cache plugin (base name `cache` or `cacher`, any owner) whose `path` or `paths` includes `node_modules`, and whose `command`/`commands` run `npm ci` or `npm clean-install` without a `node_modules` existence guard.

```yaml
steps:
  - label: "Install and test"
    plugins:
      - cache#v1:
          path: node_modules
    command: |
      npm ci
      npm test
```

## When it stays silent

- `npm ci` is guarded by a `node_modules` existence check, such as `[ ! -d node_modules ] && npm ci`
- the cache paths only cover the npm download cache (for example `~/.npm`)
- the step uses `npm install` instead of `npm ci`
- the cache plugin and the `npm ci` are in different steps, or the step is skipped (`skip:`), a wait/block/trigger/group step

Merely mentioning `node_modules` in a step without a matching cache plugin path does not trigger this rule.

## Why it matters

`npm ci` removes `node_modules` first so the installed tree matches the lockfile exactly. Any restored `node_modules` cache is discarded, while restoring and saving it still costs transfer time and cache storage on every build.

## Suggested action

Cache the npm download cache instead and keep `npm ci`:

```yaml
steps:
  - label: "Install and test"
    plugins:
      - cache#v1:
          path: ~/.npm
          key: npm-{{ checksum "package-lock.json" }}
    command: |
      npm ci
      npm test
```

Remove the `node_modules` cache, or keep it only with a guarded install. The GitHub Actions counterpart of this rule is `node-modules-cache-with-npm-ci`, and the CircleCI counterpart is `circleci-node-modules-cache-with-npm-ci`.

## Verification

Compare cache restore time plus install time before and after, and confirm the installed tree and dependency resolution are unchanged.
