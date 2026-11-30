# namespace-cache-before-checkout

Flags a Namespace cache action connected to workspace-local paths before a checkout step that can wipe those paths. Reported as a warning in default strict mode.

## Why it matters

Namespace documents that checkout wipes the workspace directory. A cache action
that bind-mounts a workspace-local directory before checkout can lose its cached
content or stop persisting new writes, because checkout removes that directory.
The recommended order is checkout first, then toolchain setup, then the Namespace
cache action, then dependency installation.

References:

- [Namespace: nscloud-cache-action prerequisites](https://namespace.so/docs/reference/github-actions/nscloud-cache-action.md)

## What it flags

A job on a static Namespace runner where a `namespacelabs/nscloud-cache-action`
step with a **workspace-local** path precedes a `actions/checkout`,
`namespacelabs/nscloud-checkout-action` or `namespace-actions/code-checkout` step
that can wipe that path. Workspace-local means a relative path such as
`node_modules` or `.yarn/cache`, a `${{ github.workspace }}/...` path, or a
preset that uses a workspace path (`cocoapods` → `./Pods`, `swiftpm` → `./.build`).

A checkout without `path:` wipes the workspace root and therefore any cached
workspace path. A checkout with an explicit `path:` only wipes that subtree, so
the rule fires only when a cached path is inside it. A checkout path containing
an unresolved expression is left alone.

Not flagged:

- Cache paths under `$HOME`, `~` or an absolute path outside the workspace, such
  as `/home/runner/.rustup`.
- Preset-only caches whose paths are outside the workspace (for example `rust`,
  `go`, `npm` with no workspace-local `path:`).
- A checkout with an explicit `path:` that does not contain the cached path, an
  expression-based checkout path, expression-based runner labels, reusable
  workflow jobs, and non-Namespace runners.

## Suggested action

Move the checkout step before the Namespace cache action. Keep cached paths,
version inputs and all other steps unchanged. If a later checkout uses an
explicit `path:`, verify it does not overlap the cached directories.

## Verification

On a warm run, confirm the cached directory still exists immediately after
checkout, then compare cache-hit output and job duration before and after the
reorder. Confirm publication and required checks are unchanged.
