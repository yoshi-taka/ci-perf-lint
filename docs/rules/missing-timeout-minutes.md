# `missing-timeout-minutes`

Reported as a warning in default strict mode, including when a heavy step has its own timeout.

Detects non-matrix jobs of interest that do not define job-level `timeout-minutes`.

Why this rule exists:

- without job-level `timeout-minutes`, the job falls back to the platform default timeout instead of a repo-specific limit
- hung or degraded jobs can keep consuming runners much longer than intended
- on release-like jobs, that can also delay follow-up publishing, locking, or finalize paths longer than intended
- on agentic or AI-assisted jobs, hangs can also burn runner time for a long time before anyone notices
- step-level timeouts help, but they do not put one ceiling around the whole job

Current MVP heuristic:

- the workflow is not manual-only
- the workflow is triggered by `push` or `pull_request`; for `issue_comment`, `pull_request_review_comment`, or `pull_request_review`, only jobs with their own agentic/AI-assisted signals are included
- the workflow has a relatively small number of jobs, so job-level timeout ownership is clear
- the job looks heavy from its commands or name (subject to the [shared lightweight check-only exclusions](missing-paths-filter.md#shared-lightweight-check-exclusions), which now include `terraform fmt -check`, `psf/black`, and a black-only pip bootstrap for `black --check`), or it is agentic enough to justify a job-level timeout; a heavy release-like job counts even when its work is action-only (for example a GoReleaser step with no `run:` command). Within this rule only, `deploy`/`publish` job ids and workflow names also count as release-like, so an action-only deploy job gets the timeout advice; the shared release-like classification deliberately excludes them because widening it would also change deep-checkout and CDK deploy advice.
- the job is not a matrix job
- the job does not define job-level `timeout-minutes`

Comment/review-triggered AI jobs are included even when a mention or other job-level condition gates them: once started, they still need a runtime ceiling. Non-agentic sibling jobs are not included solely because another job runs an AI action. This does not recommend cancellation or removing dependencies between jobs.

Command evidence uses executable/tool and supported task positions, not printed examples, comments, search patterns, or arbitrary filenames such as `cat 'build notes.txt'`. Executable substitutions still count; single-quoted literal substitutions do not. Workflow/job intent names and structured agent actions remain signals, while a step label alone on a display-only command does not establish execution.

A timed display-only step does not count as heavy-step timeout coverage or lower severity. Real build/publish/upload commands and actions can still provide that coverage; a meaningful label alongside real execution (for example `Build` with `make all`) remains an intent hint.

Typical remediation:

- set a job-level timeout that matches the expected runtime and failure budget
- leave the timeout generous enough for legitimate long-running runs

What job-level `timeout-minutes` missing usually means in practice:

- the job does not fail fast when it hangs
- the run is terminated only when the platform-level timeout is reached
- a broken external dependency, network wait, deadlock, or stalled test process can sit on a runner longer than you intended
- even if one heavy step has its own timeout, setup, download, upload, and cleanup steps can still run without a single job-wide ceiling
