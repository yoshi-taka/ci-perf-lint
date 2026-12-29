# Local Blood mutation tests

Run from the repository root with Bun and Blood 0.0.26. No additional
dependencies or CI setup. `BLOOD_BIN` overrides `blood` on PATH and the
fallback `~/.blood/bin/blood`.

```bash
# Preview only. Use the same file order and revision when replaying indices.
bun scripts/mutation/run.ts src/rules/missing_concurrency.blood

# Default selection: matching *_tests.blood for each source file.
bun scripts/mutation/run.ts --run \
  src/rules/missing_concurrency.blood \
  src/rules/prefer_fast_cache_action.blood \
  src/rules/missing_timeout_minutes.blood > "$TMPDIR/mutants.json"

# Target a shared helper with one or more explicit test files.
bun scripts/mutation/run.ts --run --limit 3 \
  --test src/rules/prefer_fast_cache_action_tests.blood \
  src/rules/shared/fast_cache_action_decision.blood

# Recheck a survivor against the complete suite. Index is zero-based.
BLOOD_JOBS=4 bun scripts/mutation/run.ts --run --all-tests --offset 34 --limit 1 \
  src/rules/missing_concurrency.blood \
  src/rules/prefer_fast_cache_action.blood \
  src/rules/missing_timeout_minutes.blood

bun test scripts/mutation/run.test.ts
```

The runner copies package sources into a temporary directory. Each distinct
test selection must pass unmodified there before mutation. It applies one
edit at a time, runs `blood test --json`, checks the selected test names
against the baseline, and restores the file before the next edit. Blood's
incremental cache remains enabled. `--timeout` limits each invocation in
seconds (120 by default, 600 with `--all-tests`). The copy isolates source
edits; tests still run with the invoking user's permissions.

Progress goes to stderr, JSON to stdout. Completed runs exit 0 if all
mutants were killed, 1 for survivors, 2 for any inconclusive result.
Setup and baseline failures abort before a score is produced.
`score = killed / (killed + survived)`; `null` if neither was observed.
Only test assertion failures and bounds checks reported by Blood count
as kills. `traps` lists tests with bounds failures. Load rejections,
timeouts, unexpected failures and changed test selections do not count.

The scanner is lexical. It skips comments, literals including interpolation
bodies, and lines containing `while`. It flips boolean literals, `&&`/`||`,
`==`/`!=`, drops `!`, shifts inclusive/exclusive comparisons with numeric
right operands, and negates simple `if` guards. It does not cover every
Blood construct or measure branch coverage. Inspect survivors for missing
assertions, unselected tests, unreachable inputs and equivalent changes.

## Initial sample

The three-file command above generated 73 mutants. After adding gate,
mixed-job and timeout tests, 72 were killed (two involved bounds checks).
The remaining change, `cache_step_count > 0` to `>= 0`, also passed all
2,026 tests. Every offender increments the cache count before insertion,
and `should_prefer_fast_cache_action` requires a nonempty offender list.
So this edit cannot change the decision in the current collector. It stays
in the raw score. These counts apply only to the sampled files.
