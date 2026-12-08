# `cache-key-per-run-value`

Flags dependency or compiler caches whose key contains a value that changes on every workflow run, such as `github.sha`, `github.run_id`, `github.run_number` or `github.run_attempt`.

## What it flags

An `actions/cache`, `actions/cache/restore` or `actions/cache/save` step whose path targets a dependency or compiler cache and whose `key` contains a per-run value. Examples include `~/.npm`, `~/.cache/pip`, Cargo registry, Gradle, Maven, `ccache`, `sccache`, Bazel disk cache, `node_modules` and Playwright browsers.

Without `restore-keys` the finding is a warning. With `restore-keys` it is a suggestion: the prefix fallback can still restore an older entry, but the exact key is never reused.

## When it stays silent

- the key uses stable inputs such as `hashFiles(...)`, `runner.os` or a pinned tool version
- the cached path is a build or test artifact rather than a reusable dependency or compiler cache (for example `dist/`, a packaged app, or a report)
- the key has no per-run value

## Why it matters

Every run writes a new cache entry that no later run can read under the same key. The cache grows with one copy per run, evicts entries that would have been reused, and pays upload time for nothing. With `restore-keys`, the fallback may still warm the cache, but the exact entry is dead weight.

## Suggested action

Remove the per-run value and key on the inputs that actually change the cache contents:

```yaml
key: npm-${{ runner.os }}-${{ hashFiles('package-lock.json') }}
restore-keys: |
  npm-${{ runner.os }}-
```

If an entry must be scoped to one run, use an artifact (`actions/upload-artifact`) for same-run handoff instead of a cache.

## Verification

Compare cache hit rate, uploaded bytes and evictions before and after. A per-run key shows an exact-hit rate near zero even when the restored files would have been identical.
