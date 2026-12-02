# namespace-artifact-actions

Flags GitHub upload-artifact and download-artifact steps on Namespace runners, where the API-compatible Namespace artifact actions are available. Reported as a suggestion in exploratory mode.

## Why it matters

Namespace provides API-compatible replacements for GitHub's artifact actions,
backed by its high-performance artifact storage. On a Namespace runner they use
the in-workspace storage path instead of the GitHub artifact upload/download
path, with the same `name`, `path`, `retention-days` and other inputs. The
replacement is only safe when every producer and consumer of the artifact also
runs on Namespace and the artifact is not published on GitHub.

References:

- [Namespace: upload-artifact reference](https://namespace.so/docs/reference/github-actions/upload-artifact.md)
- [Namespace: download-artifact reference](https://namespace.so/docs/reference/github-actions/download-artifact.md)
- [Namespace: Artifact storage](https://namespace.so/docs/architecture/storage/artifact-storage.md)

## What it flags

A job on a static Namespace runner with `actions/upload-artifact@` or
`actions/download-artifact@` **and** a literal artifact name that is both
uploaded and downloaded by Namespace jobs in the same workflow. Without that
pair the consumer may be GitHub's UI or an unobserved workflow, so the rule
stays silent.

The whole workflow must also:

- have no job on a standard GitHub-hosted runner. A `${{ matrix.os }}` style
  expression is expanded from literal matrix axes and `include` entries, so a
  matrix that can land on `ubuntu-latest`, `macos-*` or `windows-*` blocks the
  finding,
- have no non-Namespace job downloading the same artifact name. Expressions
  that resolve only to Namespace labels are still treated as Namespace jobs, and
- have no release-publishing step (`softprops/action-gh-release`,
  `ncipollo/release-action`, `actions/upload-release-asset`, `gh release upload|create|edit`).

Findings consolidate to one per job and name the affected steps. Both upload
and download steps are checked.

Not flagged:

- A workflow mixing Namespace and GitHub-hosted runners, or publishing artifacts
  to a GitHub release. GitHub-side consumers cannot read Namespace artifacts.
- A job with `container:`, which needs extra credential forwarding for the
  Namespace actions.
- A download step using `github-token`, `repository`, `run-id` or `run-name`,
  which targets another run or repository.
- A job already using a `namespace-actions` artifact action, a reusable-workflow
  job, expression-based runner labels, and non-Namespace runners.
- An upload without a matching literal download name, a mismatched pair, or a
  name containing an expression. Diagnostic artifacts that are only uploaded
  for inspection are intentionally not covered.

## Suggested action

Replace `actions/upload-artifact` with `namespace-actions/upload-artifact@v1`
and `actions/download-artifact` with `namespace-actions/download-artifact@v2`.
Keep artifact names, paths, retention, conditions and downstream consumers
unchanged. Do not change a workflow that publishes artifacts on GitHub or mixes
Namespace with GitHub-hosted jobs.

## Verification

Compare artifact upload/download duration and job wall-clock time on a warm
run. Confirm every consumer still finds the artifact, publication and required
checks are unchanged, and that no downstream job runs on a GitHub-hosted runner.
