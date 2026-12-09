# reusable-workflow-duplicate-trigger

Reported as a warning in default strict mode.

## Why it matters

A reusable workflow can also subscribe to `push` itself. If another workflow
subscribes to the same push and calls it, its build/test jobs have two execution
routes: a standalone workflow run and the reusable invocation. This can repeat
dependency installation, builds and tests without adding coverage.

## What it flags

A direct, resolved same-repository reusable call where:

- Caller and callee both accept pushes to a demonstrably overlapping branch.
- The callee declares `workflow_call` and has visible, unconditional expensive
  work.
- The call is unconditional, with no input values, matrix or prerequisite jobs.
- The callee has no declared inputs or workflow/job-level concurrency.

The warning is located at the caller's `uses`. Its provenance includes the
callee's automatic trigger. The callee's ordinary findings remain unchanged;
no jobs are expanded and no rules are rerun.

## Current heuristic

The first version handles branch pushes only: unrestricted push events and
positive literal branch lists. Glob patterns, negation, branch-ignore, tag or
path filters, malformed trigger configurations and unsupported conditions are
not interpreted.

This is deliberately incomplete. It does not follow nested calls, fetch external
workflows, substitute expressions, or infer that input values and secret
environments are equivalent. Metadata-only jobs and printed command examples
do not establish expensive execution. Conditional work alone does not qualify.
The qualifying callee job must itself have no matrix or prerequisite jobs;
other callee jobs may use either.

## Suggested action

Review which validation route is intended. Consolidate duplicate validation or
reuse suitable verified results while preserving required checks and the
validation that gates publication. Do not simply remove a release dependency or
an automatic trigger.

There is no automatic fix.

## When to ignore it

Keep both routes if they intentionally validate different configurations,
permissions or trust boundaries, or if separate required checks are necessary.
Secret availability and token permissions can differ between standalone and
called execution even when no inputs are passed.

## Suggested verification

For a matching push SHA, compare the standalone run and the caller's reusable
jobs. Check checkout revisions, executed commands, runner minutes and required
check names. After consolidation, verify that publication still waits for
successful validation of the revision being published.

The rule identifies two configured execution routes, not measured wasted
minutes or proof that two runtime environments are identical.

## Sources

- [GitHub: Reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
- [GitHub: Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#push)
- [Pinned caller example: Excalibur](https://github.com/excaliburjs/Excalibur/blob/cb61915fc2b1faec7c4bb8379e3ffd65765bc3aa/.github/workflows/release.yml)
- [Pinned callee example: Excalibur](https://github.com/excaliburjs/Excalibur/blob/cb61915fc2b1faec7c4bb8379e3ffd65765bc3aa/.github/workflows/build.yml)
