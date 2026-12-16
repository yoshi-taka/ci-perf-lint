# consider-faster-ci-provider

Suggests comparing the current CI provider with an alternative when a GitHub Actions job uses a larger or unclassified runner, or when a CircleCI job runs.

## What it detects

The rule is static: it does not check repository visibility or call external APIs. Each CI document is evaluated independently, so a repository that mixes providers gets per-workflow and per-job findings.

For GitHub Actions jobs, vendor evidence is checked before `runs-on`: a workflow under `.avrea/workflows/` or `.depot/workflows/`, or a job using an action namespace such as `useblacksmith/`, `depot/`, `namespacelabs/`, `namespace-actions/`, `runs-on/`, `buildkite/`, `bitrise-io/`, `tuist/`, `warpbuilds/`, or `circleci-public/`, identifies that vendor. Only when no vendor is identified is `runs-on` classified. String, array, and runner-group object forms are supported, and matrix expressions are expanded when the matrix is statically known.

- **Excluded**: `self-hosted` labels; runners identified by the central provider registry (Blacksmith, Depot, Namespace, Avrea, WarpBuild, Ubicloud, Tuist, Jog, Buildkite, Bitrise, AWS CodeBuild, RunsOn, and other RunnersBench vendors); and standard GitHub-hosted runners (`ubuntu-*`, `windows-*`, `macos-*`, including ARM64 labels). Standard runners are excluded because OSS repositories can use them for free.
- **Flagged**: GitHub larger runners identified by official labels (`macos-15-large`, `macos-15-xlarge`) or naming patterns (`-8core`, `-16core`, `-32-cores`); and any runner that is none of the above, because it may be a larger runner.
- **Held**: labels with an unresolved expression and no identifiable fixed part. A known provider prefix, a quoted string literal in a value position inside the expression, or a fixed `-xlarge` suffix is still judged. Comparison operands, function arguments and index keys are not treated as runner labels.

Larger-runner detection is an estimate. Larger runners can have arbitrary custom names, and a custom label may point at self-hosted hardware that was not labeled `self-hosted`.

CircleCI jobs are flagged as an external provider whose queueing and resource classes can be compared with alternatives. Buildkite and GitLab CI documents are not flagged because they are already external CI providers.

Provider patterns live in `src/rules/shared/runner-provider-registry.ts` with their source documentation. Standard GitHub labels and larger-runner patterns live in `src/rules/shared/github-runner-labels.ts`.

## Why it matters

Runner choice affects both queue time and price per minute. Once a job needs more than a standard runner, the provider itself can dominate cost and latency, so comparing providers is more useful than tuning a single job.

## Suggested action

Compare queue time, wall-clock time, and cost for the same workload on another provider before changing anything. Keep external provider runners and self-hosted runners unchanged. For CircleCI, preserve orbs, caching, artifacts, contexts, and approval steps during any comparison.

## Verification

Compare median queue time, job wall-clock time, and cost per run for the same workload on both providers. Verify cache, artifact, secret, networking, and any hardware requirements before migrating.
