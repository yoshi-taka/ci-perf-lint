# `cache-key-missing-runner-os`

Flags dependency caches in multi-OS matrix jobs whose key does not distinguish the runner OS, so only the OS that saved an entry can restore it.

## Why it matters

GitHub Actions cache entries are scoped to the runner OS, and the archive format differs between Linux, macOS and Windows. When every matrix leg computes the same key:

- the first leg uploads an entry that the other OSes can never restore
- each other leg re-downloads dependencies from scratch
- duplicate uploads compete for the repository's 10 GB cache quota and evict entries that push runs do reuse

A key that includes `${{ runner.os }}` (or `${{ matrix.os }}`) gives each OS its own entry. `enableCrossOsArchive: true` is the only supported way to share one entry across OSes, and it still requires the cached files to be portable.

The classic form is a typo: `${{ runner.OS }}` is not a GitHub Actions context property, so it expands to an empty string. Context property names are case-sensitive; the correct spelling is `runner.os`.

## What it flags

A job whose expanded `runs-on` values cover at least two of Ubuntu, Windows and macOS, with an `actions/cache`, `actions/cache/restore` or `actions/cache/save` step that:

- is not gated to one OS by `if:` (a condition mentioning `runner.os` or the matrix axis used by `runs-on` is treated as a possible gate and abstains)
- does not set `enableCrossOsArchive: true`
- has a key without `runner.os`, `matrix.os`, `strategy.job-index`, or a matrix axis that also selects the runner

The finding is reported once per job and lists the offending cache paths and actions.

## Suggested action

Add the OS to both `key` and `restore-keys`:

```yaml
key: ${{ runner.os }}-${{ matrix.node }}-npm-${{ hashFiles('package-lock.json') }}
restore-keys: |
  ${{ runner.os }}-${{ matrix.node }}-npm-
```

If a cache is deliberately shared, keep the step gated to one OS or set `enableCrossOsArchive: true` and verify the cached files are portable.

## Verification

Compare cache hit rate and uploaded bytes per OS leg before and after the change. With a shared key, at most one OS reports hits; after adding the OS prefix, each leg should get its own hits on the second run.

## Limits

The rule evaluates static `runs-on` forms only. Custom runner labels that do not name an OS, dynamically built keys through step outputs, and OS-encoding matrix axis names outside the recognized set can be missed or treated conservatively.
