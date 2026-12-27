# `reusable-workflow-redundant-matrix`

Flags matrix jobs that call a reusable workflow with identical arguments from every leg.

## What it flags

A resolved same-repository reusable call whose caller job has `strategy.matrix`, when none of these use a `matrix.*` value:

- `with:` inputs
- `secrets:`
- the job-level `if:`

For example:

```yaml
test:
  strategy:
    matrix:
      node: [20, 22]
  uses: ./.github/workflows/test.yml
  with:
    target: unit # same for both legs
```

## Why it matters

Every matrix leg is a separate invocation of the reusable workflow, and each one starts its own set of jobs. Identical arguments mean the legs repeat exactly the same build and test work, multiplying runner time without adding coverage.

## Suggested action

Pass the varying value into the called workflow:

```yaml
with:
  node: ${{ matrix.node }}
```

Or use it in the job condition, or remove the matrix and run the reusable workflow once.

## Verification

Compare the number of runs and total runner minutes for the same commit before and after, and confirm every intended matrix variation is still covered.

## Limits

Literal axes (including object-valued axes), include-only matrices, `include` and `exclude` are expanded to the actual leg count, so a matrix narrowed to one leg by `exclude` is not reported. A dynamic matrix or dynamic axis expression is assumed to be multi-leg. Remote reusable calls are not part of the local graph. A matrix used only in `concurrency:` or `permissions:` does not change the called workflow's arguments and is still reported.
