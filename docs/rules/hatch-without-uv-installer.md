# hatch-without-uv-installer

Workflow evidence uses executed Hatch invocations, including supported Python/tool wrappers and visible substitutions. Comments, labels and printed examples do not establish execution. Installing Hatch alone does not count; an actual Hatch command alongside installation still does. Repository configuration advice remains independent.

## What it flags

Flags repositories and CI jobs that use Hatch without `installer = "uv"` configured.

Hatch can delegate package installation to uv by adding one line to its config. This speeds up environment creation with no changes to Hatch commands or workflows.

## Why it matters

Hatch's default installer uses pip + virtualenv, which is slower than uv for creating environments and installing dependencies. Setting `installer = "uv"` transparently swaps in uv's resolver and installer, speeding up all `hatch run`, `hatch shell`, and `hatch env create` operations.

## Current heuristic

The rule looks for:

- a repository with Hatch configuration (`[tool.hatch.*]` in `pyproject.toml` or `[env]` in `hatch.toml`)
- absence of `installer = "uv"` in the Hatch config
- (workflow rule only) a CI job that runs `hatch` commands

The rule intentionally skips:

- repositories that already have `installer = "uv"` configured
- jobs that do not run hatch commands
- repositories without visible Hatch usage

Repository advice also inspects root plus declared uv workspace members,
respecting exclusions and managed status. Each project needs its own Hatch
environment configuration (`[tool.hatch.envs.*]` in `pyproject.toml`, or
`[envs.*]` in `hatch.toml`); Hatchling build/version metadata alone does not
establish environment usage. An installer setting in root or a sibling
cannot exempt another member. External member configuration links are skipped;
an external `hatch.toml` override leaves the project unclassified rather than
advising an edit through the link.

This extends the existing project-level text heuristic, not full TOML or Hatch
environment inheritance/override resolution. Any recognized uv installer in
the same project currently exempts that project's advice; it does not prove all
environments use uv. Legacy singular `[tool.hatch.env]` / `[env]` input remains
recognized for compatibility, but is not the recommended configuration.
Workflow evidence remains unchanged apart from recognizing canonical
`[envs.*]` in standalone `hatch.toml`; workflow cwd/environment selection is not
resolved by this extension. Repository advice now excludes build/version-only
root configuration too. Local config does not establish CI waste.

## Suggested action

For a compatible virtual environment, the official setting is:

```toml
[tool.hatch.envs.default]
installer = "uv"
```

In `hatch.toml`, use `[envs.default]`. Select a specific environment instead when
appropriate. Check custom plugins, templates, overrides and pip-specific
dependencies; preserve intentional pip environments and build-only use. Do not
edit other workspace members merely to clear a finding.

## When to ignore it

Ignore this finding when:

- the project relies on pip-specific installation behavior that uv does not support
- the team has intentionally kept the pip installer for consistency
- hatch is only used for building/publishing (not env management)

## Suggested verification

- Run `hatch env create` and `hatch run <command>` with and without `installer = "uv"`
- Compare environment creation and command startup time
- Verify that test output and tool behavior remain identical

## Sources

- https://hatch.pypa.io/latest/config/hatch/#env
- https://docs.astral.sh/uv/guides/integration/
- https://hatch.pypa.io/latest/how-to/environment/select-installer/
