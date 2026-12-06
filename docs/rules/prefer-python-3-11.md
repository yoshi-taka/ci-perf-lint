# prefer-python-3-11

## Why it matters

Python 3.11 is the "Faster CPython" milestone. Compared with 3.10, the pyperformance suite reports 10-60% faster execution (about 1.25x on average), and interpreter startup is 10-15% faster. These are interpreter benchmarks, not predicted CI savings. I/O-heavy work and native extensions may benefit little; measure total job time. Python 3.12 and 3.13 continue the work.

There is also a lifecycle reason: Python 3.10 reaches end-of-life in October 2026, and 3.9 / 3.8 are already end-of-life. End-of-life runtimes stop receiving security fixes.

## What it flags

The rule reports CI and repository configuration that pins Python below 3.11:

- `actions/setup-python` steps whose `python-version` input is below 3.11 (for example `3.9`, `3.10`).
- `strategy.matrix.python-version` values (including `include` entries) below 3.11. A setup-python step referencing `${{ matrix.python-version }}` with both older and 3.11+ versions is treated as compatibility coverage and excluded; literal old-runtime setup steps in the same job remain visible.
- Repository declarations: `.python-version`, `runtime.txt`, `tox.ini` `basepython`, and `requires-python` / `python_requires` that cannot resolve to 3.11+ (exact pins or upper bounds below 3.11).

Compatibility coverage is not a pin: a `requires-python` OR alternative that
admits 3.11, or a tox configuration with both old and 3.11+ `basepython`
environments, is excluded. Multi-line version lists are normalized to one line in
the message. It does not flag a floor-only `requires-python` such as `>=3.9`,
because that can already install on 3.11 or newer.

## Suggested action

Try Python 3.11+ for tooling that does not require an older runtime. Preserve the package's supported-version tests and support declarations:

- `actions/setup-python` `python-version` input and matrix entries
- `.python-version`
- `tox.ini` / `noxfile.py` `basepython`
- do not raise `requires-python` / `python_requires` just to speed up CI

If a pinned dependency blocks 3.11+, first confirm that upgrading it is compatible with the job's purpose. An older-runtime test can be intentional even when a newer runtime is faster. Support lifecycle policy is separate from performance tuning.

## Verification

Compare Python job wall-clock time, import/startup time, and test duration before and after moving the runtime to 3.11 or newer.

## What the scanner does

Workflow steps and job matrices are read from the GitHub Actions document. Repository version declarations are collected into a `python.versionOccurrences` signal from `.python-version`, `runtime.txt`, `tox.ini`, `pyproject.toml`, and `setup.cfg`. Version specifiers are parsed as lower/upper bounds; `||` alternatives are evaluated separately, and a declaration is flagged only when no alternative can select 3.11+. Displayed specs collapse line breaks and repeated whitespace.

Repository diagnostics inspect root plus explicitly declared uv workspace members
(`tool.uv.workspace.members`, respecting `exclude`). Each project is evaluated
independently, with at most one finding per project. Root/parent/sibling pins are
not inherited. A root-only or child-only pin needs no Python-heavy workflow.
This is local configuration evidence, not proof of the runtime used by CI.
Workflow working-directory resolution and uv's workspace-wide Python constraint
intersection are not inferred.

Discovery uses a bounded static TOML subset: literal member/exclusion arrays and
`project.requires-python`. Multiline descriptions and comments cannot supply
declarations. Unsupported inline uv tables, malformed targeted metadata and
unsupported exclusions retain only root and emit analysis warnings. Unsupported
positive patterns are skipped. Members require a static project name and must
not set `tool.uv.managed = false`. External member/member-config links, virtualenvs and
broad-scan fixture/generated/vendor noise are excluded. Explicit path prefixes
retain the existing workspace discovery policy.

Version files accept one literal Python/CPython version request; multiple requests,
PyPy and unknown formats remain unclassified. Modern minimum support floors such
as `>=3.9` remain unflagged. Do not change supported versions merely to remove a
finding.

## Sources

- https://docs.python.org/3/whatsnew/3.11.html
- https://devguide.python.org/versions/
- https://docs.astral.sh/uv/concepts/projects/workspaces/
