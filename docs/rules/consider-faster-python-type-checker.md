# consider-faster-python-type-checker

Warns when CI executes mypy and no mypy plugin or adopted alternative checker is
detected. Available in strict mode (`warning`, medium confidence), with no code-size,
mypy-version or measured-duration threshold. This identifies an evaluation
opportunity, not proof that a job is slow.

## Execution coverage

| Surface | Initial support |
| --- | --- |
| CI | GitHub Actions (including Depot syntax), Buildkite, CircleCI, GitLab CI |
| Direct | `mypy src`, `.venv/bin/mypy src` |
| Python module | `python -m mypy`, `python3 -m mypy`, `python3.12 -m mypy` |
| Environment runners | `uv run mypy`, `poetry run mypy`, `pipenv run mypy`, including Python module form |
| Runner flags | After `uv run`: `--frozen`, `--locked`, `--no-sync`, `--offline`; `--` separator for runners; unknown flags are not inferred |
| Shell wrappers | Existing shell parser supports environment assignments, `env`, `sudo`, `command`, `exec`, `time` |
| Excluded evidence | Step names, echo/printf output, comments, help/version commands, heredoc-only examples, dependency declarations alone |
| Not followed | tox/nox environments, Makefiles, package scripts, arbitrary repository scripts or reusable workflow bodies not present in the parsed documents |
| Unknown execution | Steps changing directory internally, dynamic/external working directories and unresolved explicit config paths are skipped |
| Shell scope | Existing modeled POSIX shell evidence; GitHub Actions PowerShell and other unmodeled shells are excluded |

Reports at most once per repository. A bare `mypy src` is sufficient, even without
setup-python or pip in the workflow; no broad Python ecosystem gate is required.

## Compatibility and adoption exclusions

- mypy plugin declarations in `mypy.ini`, `.mypy.ini`, `setup.cfg`,
  `[tool.mypy]` in `pyproject.toml`, and literal `--config-file` paths are checked.
  Empty plugin lists do not block the finding.
- Config discovery is repository-wide and conservative: a plugin in a nested
  project also suppresses this repository-level advice.
- **ty, Pyright, Pyrefly, Zuban and basedpyright** are recognized as adopted
  alternatives. They suppress advice when declared in supported Python dependency
  files/locks, npm `package.json` dependencies, checker config files or parsed
  executable checker/install commands.
- Python dependency coverage: `pyproject.toml` project/optional dependencies,
  dependency groups, Poetry groups and legacy uv dev dependencies; requirements/
  constraints `.txt`, `.in`, `.lock` files (including nested requirements/req/reqs
  directories); `uv.lock`, `poetry.lock`, `Pipfile`, `Pipfile.lock`.
- Checker configs: `ty.toml`, `pyrightconfig.json`, `basedpyrightconfig.json`,
  `pyrefly.toml`, `zuban.toml`, and corresponding `[tool.*]` pyproject sections.
- Missing/unreadable custom mypy configuration is not evidence of compatibility.
  Installation and plugin state hidden in custom scripts, pre-commit hook repos,
  setup.py code, external files or downloaded configuration is not fully modeled.

## Suggested action

Trial **ty (Astral), Pyright (Microsoft), or Pyrefly (Meta)** alongside mypy.
No fixed ranking is imposed. Zuban and basedpyright are suppression targets, not
additional recommendations in this rule.

These are separate checkers, not drop-in mypy replacements. Configuration,
inference, strictness, ignore comments, stubs and framework support differ.
Configuration migration support does not imply mypy-plugin compatibility.
Keep the existing required check until differences have been reviewed; do not
automatically remove mypy, silence new errors or reduce checked-file coverage.

## Measurement

Compare wall-clock time, peak memory and added/missing diagnostics using the same
runner, dependencies and checked files. Include current mypy cache and worker
settings in the baseline. Neither a checker adoption statistic nor a benchmark
on another project guarantees a speedup here.

Existing mypy upgrade/worker rules remain applicable independently.

## References

- [ty production release and benchmark methodology](https://astral.sh/blog/ty-1.0)
- [Pyright](https://github.com/microsoft/pyright)
- [Pyrefly comparison and migration support](https://pyrefly.org/en/docs/compare/)
