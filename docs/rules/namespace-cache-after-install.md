# namespace-cache-after-install

Flags a Namespace dependency cache connected after the matching install step. Reported as a suggestion in exploratory mode.

## Why it matters

The cache action links cacheable directories to the Cache Volume. If dependency
installation runs before that link exists, the install cannot populate or reuse
the cached directory, so the job pays the full download cost. The recommended
order is checkout → toolchain setup → Namespace cache action → install →
build/test.

References:

- [Namespace: nscloud-cache-action examples](https://namespace.so/docs/reference/github-actions/nscloud-cache-action.md)

## What it flags

A job on a static Namespace runner where a `namespacelabs/nscloud-cache-action`
step with a preset for a dependency family comes after an install command for
the **same family**:

| Cache preset | Install command |
|---|---|
| `npm` | `npm ci`, `npm install` |
| `pnpm` | `pnpm install` |
| `yarn` | `yarn install` |
| `bun` | `bun install` |
| `go` | `go mod download` |
| `rust` | `cargo fetch` |
| `python`, `poetry`, `uv` | `pip install`, `poetry install`, `uv sync` |
| `gradle`, `maven` | `gradle build`, `./gradlew build`, `mvn ...` |
| `ruby` | `bundle install` |
| `composer` | `composer install` |

Findings consolidate to one per job. Another Namespace cache step that already
covers the family earlier in the job suppresses the finding.

Not flagged:

- An install for a different family. For example a `bun install` before a
  `cache: rust` step does not overlap, and an explicit-path-only cache has no
  preset family to match.
- An install inside a block that the scanner cannot parse as a command
  position, an install in a previous job, expression-based runner labels,
  reusable-workflow jobs, and non-Namespace runners.

## Suggested action

Move the Namespace cache action before the matching install step, keeping
checkout and toolchain setup ahead of it. Preserve install commands, cache
modes, paths and all other steps.

## Verification

On a warm run, compare dependency download time and cache-hit output before and
after the reorder. Confirm build and test results, publication and required
checks are unchanged.
