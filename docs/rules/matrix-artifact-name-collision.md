# `matrix-artifact-name-collision`

Flags matrix jobs that upload artifacts under one static name, so every leg that reaches the step writes to the same artifact.

## What it flags

A job with `strategy.matrix` that may produce more than one leg, containing an `actions/upload-artifact` step whose `name` is missing or contains no `${{ ... }}` expression, unless a `matrix.*` condition provably leaves a single leg.

The default artifact name (`artifact`) counts as static. A name built from `matrix`, `env` or a step output is left alone because its per-leg uniqueness cannot be established statically.

## Why it matters

`upload-artifact` v4 and later treat an artifact as immutable within a run. When two matrix legs upload the same name, one leg cannot add its files to the other: the upload fails or a later leg's files are lost. That turns a green matrix into a failed or incomplete run, and reruns cost the same runner time again.

## Suggested action

```yaml
- uses: actions/upload-artifact@v4
  with:
    name: coverage-${{ matrix.os }}-${{ matrix.node }}
    path: coverage/
```

Or gate the upload to one leg:

```yaml
- if: matrix.os == 'ubuntu-latest'
  uses: actions/upload-artifact@v4
  with:
    name: coverage
```

## Verification

Compare the number of matrix legs with the number of distinct artifact names in the run, and check for "artifact already exists" errors or missing files in the uploaded artifacts.

## Limits

A `matrix.*` condition only suppresses the finding when the literal matrix and simple equality/inequality comparisons prove that exactly one leg remains. With several axes, pinning one axis is not enough. Disjunctions, negations, bare references and dynamic axes are not assumed to gate the step; `include` entries are expanded with the axes, so an include that adds a surviving leg prevents the gate from proving a single leg. Names that use `env` or step outputs are not resolved. Single-leg matrices are excluded heuristically from the static matrix shape.
