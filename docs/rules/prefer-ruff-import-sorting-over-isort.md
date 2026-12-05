# `prefer-ruff-import-sorting-over-isort`

Detects repositories that appear to use `isort` without visible Ruff import-sorting adoption.

Why this rule exists:

- Ruff can often cover import sorting in the same toolchain used for other Python checks

Current MVP heuristic:

- repository-level Python tooling files such as `pyproject.toml`, `requirements*.txt`, `setup.cfg`, `tox.ini`, or `.pre-commit-config.*` indicate `isort`
- the same project does not show visible Ruff usage in those signals

The repository collector inspects root plus declared uv workspace members,
respecting exclusions and managed status. Root, parent and sibling declarations
are not inherited. Child-only evidence needs no Python-heavy workflow; locations
refer to the owning project's files.

Root's existing text signals remain in use. Members also skip advice when their
own `ruff.toml` or `.ruff.toml` is present. External standalone config links leave
the member unclassified and warn; other external evidence files cannot supply
usage/adoption. The same supported signal filenames as the Black rule apply:
`pyproject.toml`, `requirements.txt`, `requirements-dev.txt`,
`dev-requirements.txt`, `setup.cfg`, `tox.ini` and `.pre-commit-config.yaml` / `.yml`.
Lockfiles or package.json alone do not establish member usage.

The text heuristic is retained, not a complete TOML/dependency/command parser.
Any recognized local Ruff usage exempts the project, even without the `I`
rules enabled. That can miss migration opportunities and is not proof of
import-sorting adoption. Effective ancestor/user config, `extend`, `--config`,
shared workspace dependencies and workflow cwd/commands remain unresolved;
local evidence alone does not establish CI waste.

Typical remediation:

- if repository lint policy allows it, test `ruff check --select I`
- keep `isort` if the repository intentionally relies on separate tooling behavior
- Ruff formatting does not sort imports; import sorting is a separate linter step
- compare the same files and preserve profiles, custom sections, first/third-party
  classification, source roots, exclusions, alias/comment handling and import-order
  side effects; not all isort settings have Ruff equivalents
- preserve inherited/shared policy and inspect config ownership before edits;
  do not remove root/sibling dependencies solely for a member finding

References:

- https://docs.astral.sh/ruff/faq/#how-does-ruffs-import-sorting-compare-to-isort
- https://docs.astral.sh/ruff/formatter/#sorting-imports
