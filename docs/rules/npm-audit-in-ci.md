# `npm-audit-in-ci`

Detection uses visible npm command invocations, not step names, comments, or `echo`/`printf` output. A visible command substitution still counts as execution.

Flags `npm audit` commands in GitHub Actions workflows triggered by `push` or `pull_request`, and in Buildkite, CircleCI and GitLab CI pipeline commands. Trigger conditions on non-GitHub platforms are not interpreted, so a scheduled-only pipeline can still be flagged unless its job or step name marks it as a security workflow.

Why this rule exists:

- `npm audit` queries the registry on every run, adding latency proportional to lockfile size
- advisories rarely change between commits on the same branch
- dedicated scheduled workflows or on-demand security workflows are more cost-effective

Typical remediation:

- use **Renovate** or **Dependabot** for dependency advisory alerts
- or adopt a vendor security tool (Snyk, Trivy, Grype, etc.) for deeper coverage
- if npm audit is truly needed, move it to a scheduled or `workflow_dispatch`-only workflow
