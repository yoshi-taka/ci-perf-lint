# `step-output-compared-to-boolean`

Flags `if:` conditions that compare a step or job output with an unquoted Boolean `true` or `false`.

## What it flags

Job-level or step-level conditions containing `steps.<id>.outputs.<name>` or `needs.<job>.outputs.<name>` compared with `true` or `false` using `==` or `!=`. For the `cache-hit` output this rule handles the unquoted `true`; `cache-hit == false` belongs to `cache-hit-compared-to-false`.

```yaml
- if: steps.filter.outputs.changed == true # string output vs Boolean
```

## Why it matters

GitHub Actions outputs are strings, even when the producing step writes `true` or `false`. Comparing a string with an unquoted Boolean coerces the types, so the condition usually evaluates false regardless of the output value. The guarded job or step silently stops running.

## Suggested action

Compare with the quoted string, or parse the value explicitly:

```yaml
- if: steps.filter.outputs.changed == 'true'

- if: fromJSON(steps.metadata.outputs.result).changed == true
```

## Verification

Confirm the guarded step runs when the producing step writes the expected value, and stays skipped otherwise. Compare job duration before and after if the step was meant to gate expensive work.

## Limits

Only direct comparisons in visible `if:` expressions are checked. Outputs used inside shell scripts, composite actions or reusable workflows are not evaluated. Workflow-dispatch inputs and event payload fields are real Booleans and are not flagged.
