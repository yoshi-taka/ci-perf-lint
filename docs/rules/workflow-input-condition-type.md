# `workflow-input-condition-type`

Flags `if:` conditions that use `workflow_call` or `workflow_dispatch` inputs with the wrong type.

## What it flags

For an input declared under `on.workflow_call.inputs` or `on.workflow_dispatch.inputs`, each trigger's declaration is checked separately even when both declare the same input name:

- a **boolean** input compared with a quoted string such as `inputs.flag == 'true'`
- a **boolean** input read through `github.event.inputs`, either bare (`if: github.event.inputs.flag`) or compared with a Boolean
- a **string** input compared with an unquoted Boolean such as `inputs.name == true`

## Why it matters

`github.event.inputs` converts every value to a string. A bare reference is therefore truthy even when the text is `"false"`.

Comparisons between a Boolean and a quoted string coerce both sides to numbers: `true` becomes `1`, while `'true'` becomes `NaN`. The comparison is false regardless of the input value, so the guarded job or step silently never runs (or never skips).

## Suggested action

Read typed inputs from `inputs` and compare within the declared type:

```yaml
# boolean
if: inputs.flag
if: inputs.flag == true

# string
if: inputs.name == 'true'
```

## Verification

Toggle the input between true and false and confirm the guarded job or step follows the value. A condition that never changes behavior is the failure this rule targets.

## Limits

Only visible job-level and step-level `if:` expressions are checked. Bare `inputs.<string>` references are not flagged because testing for emptiness can be intentional. Inputs inside shell scripts, composite actions and reusable workflows' callees are not evaluated, and number-typed inputs are left alone.
