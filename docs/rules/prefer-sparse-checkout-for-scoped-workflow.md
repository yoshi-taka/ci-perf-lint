# prefer-sparse-checkout-for-scoped-workflow

Shared history/script evidence distinguishes execution from displayed text. Opaque scripts, unsupported shell syntax and custom shells (including workflow/job defaults) prevent narrowing advice, even in multi-checkout jobs. Scoring remains unchanged.

Scope comes from modeled path operands, actual static redirection targets, step working directories and artifact-action paths, not printed paths, comments, API payloads or arbitrary action inputs. Dynamic/traversing paths and wildcard subtree names do not establish a narrow scope. Actual `find .`, `fd .` and other broad scans suppress the suggestion; displayed scan examples do not. Other intent/safety exclusions remain conservative.

Workspace-install and quality-command exclusions require executable tool/task evidence, not log messages, comments, search patterns, or unrelated filename arguments. Agent-inspection evidence comes from tool/action identity and its relevant task inputs, not agent names printed by another command. Executable substitutions remain evidence. Explicit quality/agent labels remain conservative intent hints, and structured agent-action prompts and unknown-execution guards still apply.

Flags build or release jobs that use only a narrow working tree and may still benefit from sparse checkout.

History-specific wording requires actual history commands or explicit checkout/name intent, not displayed `git log` examples. Repository-local sparse-checkout precedents also distinguish real builds/scans from printed or commented examples; unrelated peer logs cannot erase valid structured precedents.

## Why it matters

`fetch-depth: 0` and sparse checkout solve different problems:

- `fetch-depth: 0` keeps full history available
- `sparse-checkout` limits which paths are materialized into the working tree

Build and release jobs sometimes need history for tags, changelogs, or versioning, but still only touch a small set of repository paths. In those cases, sparse checkout can reduce checkout cost without removing visible history-aware behavior.

## Current heuristic

This rule only fires when all of the following are visible:

- the job looks build-like or release-like
- `actions/checkout` is used
- sparse checkout is not already configured
- the job either keeps full history visible or contains git-sensitive workflow logic that may still benefit from sparse checkout
- visible path usage is narrow and concentrated in a small number of subtrees
- no obvious repo-wide scan or opaque repo-local script hides wider file usage

## Suggested fix

Keep full history if it is needed, but add `sparse-checkout` entries for the visible subtrees the job actually uses.

For jobs with multiple checkouts or branch switching, treat the finding as a manual review prompt rather than a mechanical rewrite.

If the checkout is large and cone mode is used with many git index operations (`git status`, `git diff`, `git add`, `git commit`), consider Git's sparse index after checkout:

```sh
git config index.sparse true
git sparse-checkout reapply
```

`actions/checkout@v7` runs `git sparse-checkout set` without `--sparse-index`, so the explicit config plus `reapply` is needed to convert the index. Sparse index reduces index size and read/write cost (`O(HEAD)` to `O(populated)`), but does not speed fetch or working-tree materialization; skip it when the job does no index operations, uses non-cone mode, or uses older Git/external tools incompatible with the experimental `sdir` extension.

## Measurement hint

Compare checkout duration, transferred data, and total job time before and after adding sparse checkout while keeping the same history depth.
