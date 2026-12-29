# CLI differential tests

The oracle is the TypeScript CLI from `9219b1a` (1.7.0). The candidate is a
standalone Blood executable. Use Bun 1.5 and Blood 0.0.26. Run from the repo
root. The old CLI and its dependencies stay in a temporary directory.

```bash
set -euo pipefail
work=$(mktemp -d "${TMPDIR:-/tmp}/ci-perf-parity.XXXXXX")
mkdir "$work/ts"
git archive 9219b1a | tar -x -C "$work/ts"
(cd "$work/ts" && bun install --frozen-lockfile --ignore-scripts)
blood build -o "$work/lint"
bun scripts/parity/projects.ts "$work/oss"
bun scripts/parity/run.ts "$work/ts" "$work/lint" "$work/results" "$work/oss"
```

The archive downloader needs network access. It downloads the 25 public
commits in `projects.txt`, without running their build scripts or installing
dependencies. Omit the download and the last argument to run offline once
the old CLI has its dependencies. The activity test requires POSIX tools and
uses simulated GitHub responses and dummy credentials. Run outside Actions
with `GH_TOKEN` and `GITHUB_TOKEN` unset when invoking suites directly.

The runner writes one log per suite, continues after differences, and exits
nonzero if any suite fails. Use a fresh results directory for each run.
Examples for investigating an individual result:

```bash
RULE=prefer-ruby-3-yjit bun scripts/parity/mutate.ts "$work/ts" "$work/lint" "$work/ruby"
PROJECT=pytest-dev/pytest bun scripts/parity/oss.ts "$work/ts" "$work/lint" "$work/pytest" "$work/oss"
bun scripts/parity/docker.ts "$work/ts" "$work/lint"
```

- `pairs.json` contains adapted legacy fixtures and captured test inputs.
  `pairs.ts` checks the set of IDs against the old rule docs, validates
  YAML, JSON, TOML, JavaScript and TypeScript syntax,
  requires each rule to fire and then disappear, and compares both reports.
  Positive inputs are also checked in strict mode and in each CLI scope.
  Each change replaces all occurrences in one file. The two size thresholds
  use generated data and differ by a single byte or file. The activity rule
  has its own suite in `inner-loop.ts`.
- `mutate.ts` varies numeric tokens, runner and disable conditions, repeated
  evidence, and line endings. It also runs the old byte mutator seeded by the
  rule ID. It skips invalid UTF-8, NUL, and inputs rejected by the YAML/JSON
  prefilter. Passing the prefilter does not imply a valid CI configuration,
  shell command or source file. `*.input.json` identifies the changed file
  and replacement contents for each mismatch.
- `shell`, `versions`, `docker`, `cross-ci`, `yaml` and `source` generate
  domain-specific examples. Each accepts the two absolute paths shown above.
- `oss.ts` runs strict and exploratory in fresh TypeScript processes to avoid
  reusing previously expanded composite actions. `--top 1000` keeps added
  Blood groups from displacing shared ones. Archives omit Git history,
  submodule contents, ignored files, and local settings.

`compare.ts` compares JSON, stderr and exit status for pairs, mutations and
OSS. It normalizes timestamps, warning and abstention order, selected
directory lists, and the three Blood-only rules and their derived fields.
It preserves duplicate counts and shared finding order. A mismatch needs
triage: the oracle can also have bugs. A positive/negative pair does not
establish coverage of all branches of a rule.
