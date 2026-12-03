# `missing-path-ignore-for-non-code`

Reported as a warning in default strict mode.

Detects heavy workflows that do not ignore obviously non-code changes such as docs and markdown.

Meta-workflow exclusions distinguish executable work and explicit intent from printed examples or comments. Displaying a word such as `triage` does not exempt an otherwise heavy workflow.

Why this rule exists:

- documentation-only changes often should not spend the same CI budget as code changes

Current MVP heuristic:

- the workflow passes the shared "heavy" heuristic (workflow/job names or step signals), unless it runs only known lightweight checks
- no `paths-ignore` entry looks like docs or markdown exclusions
- workflows or jobs explicitly named for docs/documentation are excluded: documentation is their input, not an unrelated change. Generic `missing-paths-filter` advice remains independent.

The gate uses the [shared lightweight-check exclusions](missing-paths-filter.md#shared-lightweight-check-exclusions).
Unknown work preserves the existing heavy classification; a lightweight check
does not exempt a workflow that also runs tests or other non-check-only work.

Typical remediation:

- add `paths-ignore` entries for docs, markdown, and similar non-code content where safe
