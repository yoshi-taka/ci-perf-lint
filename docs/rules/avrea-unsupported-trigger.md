# avrea-unsupported-trigger

An Avrea CI workflow can declare a GitHub Actions event that Avrea CI never runs, leaving the workflow present but idle.

## Why it matters

Avrea CI schedules `push`, `pull_request`, `workflow_dispatch`, `workflow_run`, and reusable-workflow calls. Events such as `schedule`, `repository_dispatch`, `pull_request_target`, and `merge_group` do not create Avrea CI runs. The YAML remains valid, so the gap is easy to miss until a required check or scheduled job never appears.

## What it flags

A workflow in `.avrea/workflows/` whose `on` block contains an event outside the supported set.

## Suggested action

Keep unsupported-event work on GitHub Actions, or move it to a supported Avrea CI trigger. Do not assume a copied workflow runs just because the file is valid YAML.

## Verification

Trigger the event and confirm a matching Avrea CI run appears in the console. A missing run means the trigger is still unsupported.
