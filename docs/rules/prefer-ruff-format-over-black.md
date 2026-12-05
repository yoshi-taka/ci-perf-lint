# `prefer-ruff-format-over-black`

Detects repositories that appear to use `black` without visible Ruff formatting adoption.

Why this rule exists:

- Ruff can often replace a dedicated Python formatter path with a faster unified toolchain

Current MVP heuristic:

- repository-level Python tooling files such as `pyproject.toml`, `requirements*.txt`, `setup.cfg`, `tox.ini`, or `.pre-commit-config.*` indicate `black`
- the same project does not show visible Ruff usage in those signals

The repository collector inspects root plus declared uv workspace members,
respecting exclusions and managed status. Root, parent and sibling tooling
declarations are not inherited. Child-only evidence needs no Python-heavy
workflow. Findings point to that project's own evidence file.

Root's existing text signals remain in use. Members use the same file-based
signals and also skip advice when their own `ruff.toml` or `.ruff.toml` is
present. An external standalone config leaves the member unclassified with an
analysis warning, rather than advising edits through its link. External member
evidence files cannot establish Black usage or local Ruff adoption.

For newly covered members, a standalone isort `profile = "black"` assignment
alone is not Black usage. This does not make the existing word-matching heuristic
a complete TOML/dependency/command parser. Descriptions, comments, stale
declarations or other unrelated tool-name occurrences can still mislead it.
The supported evidence files are `pyproject.toml`, `requirements.txt`,
`requirements-dev.txt`, `dev-requirements.txt`, `setup.cfg`, `tox.ini` and
`.pre-commit-config.yaml` / `.yml`; lockfiles and package.json alone do not
establish member Python tooling usage.

Any recognized local Ruff usage still exempts the project, even if Ruff is only
used as a linter. This is a retained heuristic, not proof of `ruff format`
adoption. Ruff's effective ancestor/user config, `extend`, `--config`, shared
workspace dependencies and workflow cwd/command selection are not resolved.
Local absence does not establish CI waste.

Typical remediation:

- if repository formatting policy allows it, test `ruff format`
- keep `black` if the repository intentionally relies on its exact formatting behavior
- compare the same files, target Python version, exclusions and preview/line-length
  settings; Ruff has intentional output differences from Black
- preserve inherited/shared policy and check config ownership; do not remove
  root/sibling dependencies solely to clear a member finding

References:

- https://docs.astral.sh/ruff/formatter/
- https://docs.astral.sh/ruff/formatter/black/
