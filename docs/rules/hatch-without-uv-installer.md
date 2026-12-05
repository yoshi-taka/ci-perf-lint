# hatch-without-uv-installer

Workflow evidence uses executed Hatch invocations, including supported Python/tool wrappers and visible substitutions. Comments, labels and printed examples do not establish execution. Installing Hatch alone does not count; an actual Hatch command alongside installation still does. Repository configuration advice remains independent.

## What it flags

Flags repository configuration and supported CI virtual-environment work without
an enabled uv installer.

Hatch can delegate package installation to uv through environment configuration
or `HATCH_ENV_TYPE_VIRTUAL_UV_PATH`. Check compatibility and measure the selected
environment; merely using Hatch does not establish CI waste.

## Why it matters

Hatch's default virtual installer uses pip + virtualenv. A compatible environment
can use uv instead; savings depend on dependencies and environment reuse.

## Current heuristic

The workflow rule resolves:

- Literal step > job > workflow working directories and the nearest owning
  `pyproject.toml`/`setup.py`, within the analyzed repository.
- A single same-repository checkout path. Child projects are resolved even when
  root has no Hatch configuration; root/sibling settings cannot exempt them.
- Standalone `envs` taking precedence over the owner's `tool.hatch.envs` as a
  whole table; a build-only `hatch.toml` leaves pyproject environments intact.
- Literal selected environments: `hatch run [ENV:]command`, `-e`/`--env`,
  `HATCH_ENV`, `hatch shell`, `hatch env create [ENV]`, and configured
  `hatch-test` for `hatch test`. The `ENV:` prefix overrides the root selector.
- Default/template inheritance, `detached = true`, self-templates, explicit
  installer overrides and literal `uv-path` for standard virtual environments.
- Effective workflow/job/step env, command-local assignments and step-local
  exports. Nonempty `HATCH_ENV_TYPE_VIRTUAL_UV_PATH` enables uv; an empty value
  falls back to file configuration. Dynamic values remain unclassified.

At most one workflow finding per job, at the first supported pip-backed work.
Build/publish, help/list/show commands and installing Hatch alone do not count.

Unknown cwd/selectors, matrix/override configuration, custom plugins, cyclic or
missing templates, unsupported TOML shapes, external config/directory links,
foreign/multiple checkouts, custom shells and shell `cd`/control flow are
unclassified, not silently replaced by root defaults. Visible relevant
`GITHUB_ENV` writes make later job state unknown, even when conditional; a
literal step env can override that uncertainty. Writes are not interpreted as
executed shell and do not affect earlier steps or other jobs.

The bounded TOML reader is not a full validator. Arbitrary scripts/actions,
user/global config, implicit test matrices and checkout-ref content are not
evaluated. Analysis assumes the checked tree represents the checkout and normal
clean-CI defaults. Dynamic arguments after a literal `hatch run` command do not
change its selected environment; dynamic selectors are not resolved.

Repository advice also inspects root plus declared uv workspace members,
respecting exclusions and managed status. Each project needs its own Hatch
environment configuration (`[tool.hatch.envs.*]` in `pyproject.toml`, or
`[envs.*]` in `hatch.toml`); Hatchling build/version metadata alone does not
establish environment usage. An installer setting in root or a sibling
cannot exempt another member. External member configuration links are skipped;
an external `hatch.toml` override leaves the project unclassified rather than
advising an edit through the link.

Repository advice remains a separate project-level text heuristic, not the
workflow resolver. Any recognized uv installer in the same project currently
exempts that project's repository advice; it does not prove all environments
use uv. Legacy singular `[tool.hatch.env]` / `[env]` input remains recognized
there for compatibility, but is not a valid workflow installer setting.
Repository advice excludes build/version-only root configuration. Runtime-only
enablement does not rewrite checked-in repository configuration.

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
