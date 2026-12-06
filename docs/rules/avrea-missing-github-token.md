# avrea-missing-github-token

A release, comment, pull-request, or GitHub API write step in Avrea CI runs without a writable GitHub token.

## Why it matters

Avrea CI does not import GitHub secrets. Its optional GitHub token is read-only, and a `permissions` block in the workflow does not create one. Actions and commands that publish releases, comment on pull requests, or call write GitHub APIs therefore fail even though the YAML looks complete.

## What it flags

A job in `.avrea/workflows/` that uses a known GitHub-writing action or a `gh` write command without an explicit token from Avrea secrets or another custom token input. Plain `git push` is not inferred because repository-level credentials may supply it. Fork pull requests never receive managed credentials.

## Suggested action

Keep GitHub-writing workflows on GitHub Actions, or provide an explicit GitHub App or fine-grained token in Avrea secrets and pass it to the step. Keep least privilege and never expose long-lived tokens to fork pull requests.

## Verification

Run the workflow and confirm the GitHub write succeeds without relying on an empty `GITHUB_TOKEN`.
