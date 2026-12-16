# disable-spotlight-indexing-on-hosted-macos

GitHub-hosted macOS jobs pay for Spotlight indexing that usually has nothing to do with the build. Disabling it at the start of the job can free several minutes of CPU and reduce disk contention.

## Why it matters

After a macOS runner boots, `mds` and `mdworker` index the filesystem. The actions/runner-images Discussion #5032 measured roughly 23–45% CPU for about 3–4 minutes during that pass. Indexing also competes for disk I/O with Xcode builds and simulators; Issue #13096 describes unstable build times caused by simulator and MDS disk contention.

GitHub's macOS images erase and rebuild the indexes while the image is built (actions/runner-images #1876), then wait for indexing to settle. That helps the initial state, but files created or modified by the job still trigger indexing during the build. A 2023 proposal to disable Spotlight and coreduetd in the images was closed unmerged (actions/runner-images #7324).

## What it flags

Flags a job when all of the following hold:

- it runs on a standard GitHub-hosted `macos-*` runner
- it is not a container job or a reusable-workflow call
- it contains an executable shell command
- no earlier command disables indexing
- no command in the job depends on Spotlight

Recognized mitigations are `mdutil -i off` (with or without `-a`) and stopping `com.apple.metadata.mds` with `launchctl`. `mdutil -X` only erases the index, so it does not count as disabling indexing on its own.

The rule does not flag a job that uses `mdfind` or `xcversion`. `xcode-install`/`xcversion` locates Xcode through Spotlight; this is why actions/runner-images reverted its 2020 Spotlight disable (actions/runner-images #1683, #1760, #1763). Other Xcode selection commands such as `xcode-select` and `DEVELOPER_DIR` do not need Spotlight.

## Suggested action

At the start of the job, before build or test steps:

```yaml
- name: Disable Spotlight indexing
  run: |
    sudo mdutil -a -i off
    sudo mdutil -X /
```

Keep Spotlight enabled if the job uses `mdfind`, `xcversion`, or another tool that discovers files through the metadata index. Excluding only some paths is not usually worthwhile: Discussion #5032 estimated that excluding `/Applications` saved only about one minute of the startup indexing.

This is an ephemeral runner, so erasing the index with `-X` does not cost a later rebuild on the same machine; it just does not stop indexing by itself.

## Verification

Compare total job duration, CPU usage, and disk contention with indexing enabled and disabled. Also run the job's tooling once with Spotlight disabled to catch any hidden `mdfind` dependency.

## Compatibility notes

- `mdutil` requires `sudo`; the rule targets standard hosted runners, where that is available.
- Disabling indexing does not necessarily stop an indexing pass that is already running.
- The rule is heuristic: it cannot tell how much of a job's time is spent on file-heavy work.
- `runs-on` must statically resolve to a standard `macos-*` label. Jobs that use an expression, a self-hosted label, or a larger-runner label such as `macos-15-xlarge` are not evaluated.
- A mitigation hidden inside a composite action (for example, a local `free-space-macos` action) is not visible to the rule.

## Sources

- https://github.com/actions/runner-images/pull/1683
- https://github.com/actions/runner-images/issues/1760
- https://github.com/actions/runner-images/pull/1763
- https://github.com/actions/runner-images/pull/1876
- https://github.com/actions/runner-images/discussions/5032
- https://github.com/actions/runner-images/pull/7324
- https://github.com/actions/runner-images/issues/13096#issuecomment-3386554979
- https://github.com/electron/electron/blob/main/.github/actions/free-space-macos/action.yml
- https://github.com/coder/coder/blob/main/.github/workflows/nightly-gauntlet.yaml
- https://github.com/cirruslabs/macos-image-templates/blob/main/templates/base.pkr.hcl
