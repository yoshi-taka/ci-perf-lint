# `matrix-shard-denominator-mismatch`

Flags sharded test commands whose literal shard denominator does not match the number of values in the matrix axis that drives the shard index.

## What it flags

A matrix job running a command such as:

```yaml
run: npx jest --shard=${{ matrix.shard }}/4
```

when the `shard` axis has three values. The same check covers Playwright and Vitest `--shard` forms and pytest-split's `--splits M --group ${{ matrix.group }}`.

## Why it matters

The matrix creates one job per shard value.

- A denominator larger than the matrix leaves the extra shards unexecuted, so part of the test suite never runs.
- A denominator smaller than the matrix runs some tests more than once, duplicating runner time and artifact names.

Both cases look green while the test selection is wrong.

## Suggested action

Keep the shard index and the denominator from one source:

```yaml
matrix:
  shard: [1, 2, 3]
run: npx jest --shard=${{ matrix.shard }}/${{ strategy.job-total }}
```

`strategy.job-total` is only the shard count when the shard axis is the only axis. Otherwise use a literal that matches the shard axis, or compute both from one matrix expression.

## Verification

Compare the number of executed tests in the merged shard report with an unsharded run, and check that every shard index appears exactly once.

## Limits

Only literal denominators next to a visible `matrix.<axis>` expression are checked. Dynamic denominators, excluded matrix combinations and shard counts supplied by step outputs are not resolved.
