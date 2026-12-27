# CI Perf Lint

[![CodSpeed](https://img.shields.io/endpoint?url=https://codspeed.io/badge.json)](https://codspeed.io/yoshi-taka/ci-perf-lint?utm_source=badge)

<a href="https://ci-perf-lint.veritycost.com/">
  <img src="https://raw.githubusercontent.com/yoshi-taka/ci-perf-lint/main/docs/assets/home.png" alt="ci-perf-lint — Find CI waste. Know what to fix first." width="640">
</a>

Find CI waste. Know what to fix first.

CI Perf Lint scans CI workflows, source code, and tooling configuration for avoidable work—from redundant installs to expensive build patterns.

Get a prioritized improvement plan, not just warnings: where the waste is, what to change, and how to verify the result.

Watch the 30-second overview.

https://github.com/user-attachments/assets/3d83ac05-d0c6-4d72-8f0b-7164ea37c687

## Quick start

Run from your repository. No configuration required.

```sh
bunx ci-perf-lint
# or
npx ci-perf-lint
```

From 1.6, `ci-perf-lint` contains the CLI directly. If you previously installed
`@yoshi-taka/ci-perf-lint`, replace that dependency with `ci-perf-lint`.
The command name stays the same; existing published scoped versions remain available.

## Example

An abbreviated, illustrative report:

```text
Top findings

1. missing-path-ignore-for-non-code
   Context:
     A heavy workflow has no path filter for docs-only changes.
   Why it matters:
     Small documentation changes can still trigger expensive CI.
   Suggested action:
     Add safe path exclusions, or gate heavy jobs if checks
     are required.
   Measurement hint:
     Confirm docs-only changes skip heavy work without leaving
     required checks pending.

2. avoid-svg-component-imports
   Context:
     SVG component imports found in source files.
   Why it matters:
     Component transforms add work when asset URLs suffice.
   Suggested action:
     Use asset URL imports where component behavior
     is unnecessary.
   Measurement hint:
     Compare transform time and bundle/module counts.
```

CI YAML is only part of the picture. Slow builds and tests can come from source imports, package scripts, Dockerfiles, or tool configuration. CI Perf Lint checks those alongside your workflows.

## Why not just ask AI?

I build this tool with AI, too. In my experience, it rarely brings up niche CI performance optimizations unless I explicitly ask it to focus on that area.

CI Perf Lint encodes that specialized knowledge as repeatable static checks. It identifies patterns worth investigating and gives your agent concrete findings to work from.

Let the tool find the patterns. Let AI adapt the fixes to your repository.

```sh
bunx ci-perf-lint |
  claude -p "Review these findings and propose fixes"
```

The default output is an AI-ready handoff with prioritized findings, affected locations, suggested changes, and measurement hints.

## Coverage

GitHub Actions · Buildkite · CircleCI · GitLab CI

Checks cover triggers, concurrency, dependency caching, checkout and artifact overhead, duplicate work, Docker builds, and source/tooling performance patterns.

Depot workflows use GitHub Actions support. Individual rule coverage varies by platform.

Same-repository composite actions referenced from a workflow are expanded into their calling jobs, so rules audit their steps at the action's own file and line. Each composite action is expanded once per repository.

Pointing the tool at a directory that is not a git repository but contains sibling repositories audits each repository separately, so root-level Gradle, Docker, and package signals stay scoped to the repository that owns them.

CircleCI orb implementations are not fetched. When orb commands stay opaque, `setup_remote_docker` or an orb `dockerfile:` parameter is treated as medium-confidence Docker build evidence. Repository Dockerfiles are inferred only when one of those signals exists and no explicit `dockerfile:` target is found; test/example paths are skipped, inferred build contexts are not used for context-sensitive rules, and truncation is reported. A Gradle-named orb plus `settings.gradle`/`build.gradle` is treated as medium-confidence Gradle evidence. The CLI reports how many orb references could not be expanded.

[Browse the rules →](https://ci-perf-lint.veritycost.com/rules/)

## Usage

```sh
# Audit another repository
bunx ci-perf-lint /path/to/repo

# Export a shareable report
bunx ci-perf-lint --format markdown

# Export all findings as JSON
bunx ci-perf-lint --findings-only --format json

# Export SARIF for GitHub code scanning
bunx ci-perf-lint --format sarif > ci-perf-lint.sarif

# Print GitHub Actions annotations
bunx ci-perf-lint --format github

# Emit a GitLab Code Quality report
bunx ci-perf-lint --format gitlab > gl-code-quality-report.json

# Focus on workflows or repository source/tooling
bunx ci-perf-lint --workflow-only
bunx ci-perf-lint --repository-only

# Include broader suggestions
bunx ci-perf-lint --mode exploratory

# Only fail CI on warnings or errors
bunx ci-perf-lint --fail-on warning

# Preview or apply safe fixes
bunx ci-perf-lint --diff
bunx ci-perf-lint --fix
```

By default, the report shows the top five rule groups. Use `--top N` to change the limit, or `--findings-only` for the full, ungrouped list. With `--findings-only`, an explicit `--top N` limits individual findings instead.

Repeated package findings with the same rule and suggested action share one
summary, showing the affected package count and up to five representative
locations. Different fixes remain separate groups. Use `--show-all-locations`
to expand the paths, or `--findings-only` for every individual diagnostic.
JSON retains the full finding list.

Recognized TypeScript compatibility-test targets are not upgrade warnings.
JSON retains them in `compatibilityFindings`; `--findings-only` includes them
after actionable findings. Those targets alone do not fail the CLI.

Strict mode is the default; exploratory mode includes broader suggestions.

Static analysis identifies opportunities, not guaranteed savings. Review changes and measure their effect.

Exit codes: `0` no findings at or above the `--fail-on` threshold · `1` findings at or above it · `2` CLI or target error. The default threshold is `suggestion`; `--fail-on warning` ignores suggestions, and `--exit-zero` always exits `0` for findings.

See `bunx ci-perf-lint --help` for all options.

## Development

```sh
bun install
bun run lint
bun run audit:static
bun run test
```

[Adding a rule](https://github.com/yoshi-taka/ci-perf-lint/blob/main/docs/adding-a-rule.md)
