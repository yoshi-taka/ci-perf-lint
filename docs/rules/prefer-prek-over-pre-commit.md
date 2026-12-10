# `prefer-prek-over-pre-commit`

Flags CI jobs that run pre-commit where prek can do the same work with a faster, cacheable setup. GitHub Actions jobs are also checked for `pre-commit/action`.

## Why it matters

prek is a Rust reimplementation of pre-commit that reads the same `.pre-commit-config.yaml` and hook repositories. It runs hooks in parallel by priority, uses a single binary with no Python runtime, and shares toolchains between hooks instead of preparing a separate Python environment for each one.

pre-commit prepares those environments on every cold run. `pre-commit/action` caches `~/.cache/pre-commit` internally, so the repeat cost is mostly the slower runner and serial hook execution; a direct `pre-commit run` without a cache step pays for environment setup again on every job.

## What it flags

A job that uses any of:

- `pre-commit/action@...` (GitHub Actions only)
- `pre-commit` or `pre_commit` at command position, including `uvx pre-commit`, `pipx run pre-commit`, and `python -m pre_commit`, in GitHub Actions, Buildkite, CircleCI or GitLab CI

unless the same job already uses `j178/prek-action@...` (GitHub Actions) or `prek`. One finding is reported per job.

## Suggested action

Replace pre-commit with prek:

```yaml
- uses: j178/prek-action@<pinned-sha> # installs prek and caches PREK_HOME by default
```

For a manual install, prek is published as a binary wheel on PyPI (`pip install prek`, `pipx install prek`, or `uv tool install prek` when uv is available) and through `taiki-e/install-action`. Then run:

```sh
prek run --all-files
```

`PREK_HOME` holds hook repositories, environments, toolchains and logs. It defaults to `~/.cache/prek` on Linux and macOS and `%LOCALAPPDATA%\prek` on Windows. `j178/prek-action` caches it by default; a manual cache key should include the runner OS, the prek version, and the hook configuration.

## Compatibility

prek supports existing pre-commit YAML configurations, hook repositories and manifests, and the main subcommands. The documented gap is `pre-commit hazmat`; maintenance commands are available as hidden aliases. Known behavioral differences are limited (for example, file-identification precedence). Some hook languages rely on system toolchains rather than managed installations, as they can with pre-commit.

## Verification

Compare hook setup time and total job duration with the same configuration before and after the switch. Confirm that every hook still runs and that cache restore hits on the second run.
