# pdm-without-use-uv

PDM can delegate resolution and installation to uv. This rule identifies local
PDM configuration or supported CI commands without an enabled uv backend, for
compatibility review—not automatic replacement of an intentional backend choice.

## What it flags

- Repository advice requires checked-in `pdm.lock` or `pdm.toml` in root or a
  declared uv workspace member. `[tool.pdm]` / `pdm-backend` alone is build
  metadata, not manager usage. Workflow-only child usage no longer invents a
  root configuration finding.
- A repository finding is suppressed when CI visibly enables uv for PDM work,
  through a truthy `PDM_USE_UV` step environment or `pdm config use_uv true`.
  Explicitly disabled settings still report.
- GitHub Actions advice examines literal `pdm install`, `sync`, `lock`, `update`,
  `add` and `run` commands. Configuration-only, build/publish-only, help, version
  and dry-run commands do not by themselves trigger a workflow warning.
- A disabled `PDM_USE_UV` environment is reported as an explicit disable, not a
  missing `use_uv` setting.

## Suggested action

First confirm that the identified command actually performs relevant dependency
work. If compatible, install uv and run `pdm config --local use_uv true` from the
owning project's directory. This writes the root key in its **pdm.toml**, not
`[tool.pdm]` in pyproject.toml. An overriding `PDM_USE_UV=false` must be reviewed
separately; adding the file setting cannot override that environment.

Preserve intentional disables, compatibility tests and shared/symlinked config
ownership. Check PDM >=2.19, uv availability, PEP 582, editable VCS dependencies,
source filters, resolution exclusions and lock/update strategies before changing
the experimental backend. Do not edit root/sibling projects just to clear a
child's warning.

## Verification

Compare equivalent lock/install/test results and total job time before and after
the change. A checked-in file or backend setting alone does not establish wasted
CI work or measured savings.

## What the scanner does

For supported GitHub Actions commands:

1. Resolve literal cwd: step `working-directory`, then job defaults, then workflow
   defaults. Map a single same-repository checkout path back into the analyzed tree.
2. Find the nearest owning `pyproject.toml` inside that repository. A child
   manifest stops ancestor project-config lookup. If no ancestor manifest exists,
   require local PDM config/lock evidence for the cwd fallback.
3. Read that owner's `pdm.toml` root `use_uv` using a bounded static TOML subset.
   Absent local settings use the visible same-job global setting or the normal
   clean-CI default, not another project's config.
4. Apply workflow/job/step env precedence and supported literal command-local
   assignments/exports. Explicit `PDM_USE_UV` wins over local/global file state.
5. Track exact `pdm config [--local] use_uv true|false` commands in order within
   one job. Local writes affect only that owner; global writes are shadowed by
   explicit local config. Conditional writes remain unknown. Nothing propagates
   from other jobs/workflows or from later commands to earlier work.

The rule emits at most one workflow warning per job, at its first supported
disabled-backend work step. It retains direct commands, simple Python module/uv
wrappers and visible substitutions without cross-subshell mutations. Printed
examples and labels do not establish execution or configuration.

Dynamic cwd/env/project selectors, shell `cd`/control flow, unsupported shells,
foreign/multiple checkouts, custom/global project/config selectors, legacy
`.pdm.toml`, linked paths and detected invalid/unsupported static config stay unclassified;
they do not fall back to root flags. Persisted `GITHUB_ENV` writes to PDM settings
make later job state unknown. Arbitrary scripts, actions, matrix rows and user
configuration are not executed or generally interpreted. The analyzed tree is
assumed to represent the same-repository checkout; different checkout refs are
not fetched to resolve configuration.

Repository advice remains a separate checked-in configuration heuristic,
respecting existing uv workspace exclusions/managed status and external-link
policy. CI evidence that enables uv for PDM work suppresses that advice; an
explicit disable does not.

## Sources

- https://pdm-project.org/en/latest/usage/uv/
- https://pdm-project.org/en/latest/reference/configuration/
