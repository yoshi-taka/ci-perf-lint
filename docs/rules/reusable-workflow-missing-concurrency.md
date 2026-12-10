# reusable-workflow-missing-concurrency

Superseded PR validation can keep occupying runners when expensive work is
hidden inside local reusable workflows without concurrency protection.
Reported as a warning in strict mode.

## Why it matters

A small PR workflow can launch a large build/test workload through a job-level
`uses`. Auditing the caller or the call-only callee separately can miss that
subsequent PR updates launch more work while the old invocation continues.

## What it flags

The warning is attached to a PR caller job that reaches visible expensive
validation along a path without workflow/job concurrency. The entire cancelable
call subtree must have supported validation-only evidence; finding one test job
is not enough if another job publishes or modifies external state.

The rule uses already-parsed local workflows, follows at most four workflow
levels including the caller, and never expands matrix legs or reruns rules.
Caller and callee evidence are composed in the diagnostic provenance.

## Current heuristic

- Only `pull_request` workflows accepting `synchronize` are considered, not
  `pull_request_target`, release or publication roots.
- Workflow-level concurrency protects its subtree; call-job concurrency
  protects that invocation. Unrelated sibling-job concurrency does not protect
  another job.
- This rule checks missing configuration, not group effectiveness. An existing
  group on a path causes abstention even if its expression or cancellation
  behavior is unknown.
- Existing `missing-concurrency` findings are not repeated under this rule.
- Unknown/external calls, cycles, depth truncation, caller matrices and
  unresolved input-dependent behavior cause abstention.
- Publication, deployment, report-storage writes, unsupported actions and
  opaque commands/scripts cause abstention for the affected outer call.
- Package scripts are inspected as text through cached repository manifests.
  They are never executed. Missing or unsupported script evidence is unknown,
  not proof of cancellation safety.

The first supported workload subset is deliberately small: standard checkout
and selected setup actions, recognized local validation tools, and resolvable
package scripts with their execution hooks on standard hosted runners.
Containers, services, deployment environments, nonempty environment variables,
custom shells, checkout overrides, package-context overrides, shell substitution
and redirection are unknown. Effective workflow/job working directories are
respected when locating manifests.

Dependencies, plugins, test code and runner hooks can have effects not visible
in the manifests; the rule does not certify interruption safety.

## Suggested action

Review **job-level concurrency on the PR caller only**, with a group that
distinguishes the workflow, PR and job. Only cancel superseded validation after
checking interruption safety, reports and required checks.

Do not put a canceling group into a shared callee: it may also be a gate for a
nightly release. Do not cancel entire workflows or publication/deployment jobs.
No automatic fix is provided.

## Suggested verification

Push another commit while the same PR is being validated. Check that superseded
validation stops, the newest required checks complete and unrelated PRs remain
independent. Compare runner minutes, and confirm release gates and publication
behavior have not changed.

The warning establishes a configured protection gap, not measured overlap,
guaranteed savings or a proof that arbitrary build/test code is safe to kill.

## Sources

- [GitHub: Control workflow concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
- [GitHub: Reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
- [Pinned PR caller: ragbits](https://github.com/deepsense-ai/ragbits/blob/32074a71324239ba677234a67737ed65fb678eeb/.github/workflows/pull-request-checks.yml#L59-L73)
- [Pinned client validation: ragbits](https://github.com/deepsense-ai/ragbits/blob/32074a71324239ba677234a67737ed65fb678eeb/.github/workflows/shared-client.yml)
