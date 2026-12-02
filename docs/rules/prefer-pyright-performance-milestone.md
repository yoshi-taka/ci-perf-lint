# prefer-pyright-performance-milestone

Detects exact Python dependency pins and resolved versions of Pyright below 1.1.372 in repositories with Python-heavy CI.

## What it detects

- Exact `pyright==...` requirements, including extras and `.postN` releases.
- Exact Poetry dependency versions and exact requirements in `pyproject.toml` dependency arrays.
- Pyright package records in `uv.lock` and `poetry.lock`.
- Nested manifests, requirements/constraints files, and `requirements/`, `req/`, or `reqs/` text dependency files.

Reports at most one finding per repository. Version 1.1.372 itself is excluded.
Ranges (`>=`, `^`, `~`, wildcards), prereleases, comments, basedpyright,
npm dependencies, pre-commit revisions, and inline workflow installs are not detected.
A range whose lower bound is old does not prove an old version is installed.
Pins and locks are configuration evidence, not proof that a CI job executes them.
The Python-heavy gate recognizes executable `rye sync` (including
`rye sync --all-features`). Merely installing Rye through curl, mentioning the
command in logs, or invoking opaque scripts without recognized Python evidence
does not open the gate. Script contents are not followed.

## Why it matters

[Pyright 1.1.372 release notes](https://github.com/microsoft/pyright/releases/tag/1.1.372)
report an average 12% type-analyzer performance improvement from internal data
structure changes allowing V8 to generate more optimal code.
This is an upstream measurement, not a guarantee of equivalent total CI savings.

## Suggested action

Upgrade to at least 1.1.372, regenerate the relevant lockfile, and run the existing
type check. Review changed diagnostics; do not automatically suppress errors or
reduce checking scope. No checker migration or threading change is proposed.

## Measurement

Compare Pyright wall-clock time using the same runner and project inputs.
