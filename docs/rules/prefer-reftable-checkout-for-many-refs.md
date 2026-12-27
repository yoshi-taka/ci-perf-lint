# prefer-reftable-checkout-for-many-refs

Recommends enabling Git's reftable backend before a full-history `actions/checkout` in repositories with many refs.

## Why it matters

`fetch-depth: 0` fetches all branches and tags, so repositories with many refs can spend time reading and updating files-format refs. Git's reftable backend stores many branches, remote-tracking branches and tags compactly and reduces ref update/read overhead. It does not speed up object pack transfer; it targets local ref handling.

## What it flags

A warning in strict and exploratory modes when all of these hold:

- the repository has at least 1,000 refs across `refs/heads`, `refs/remotes` and `refs/tags`, counted with `git for-each-ref --format='%(refname)'`;
- the job contains an `actions/checkout` step with `fetch-depth: 0` (number or string `0`); shallow/default checkouts are skipped;
- the checkout major version is `actions/checkout` v2 through v7 (verified v2.7.0–v7.0.1). v1, unknown/future majors and commit-SHA refs are skipped until their init behavior is verified;
- no earlier enabled step sets `init.defaultRefStorageFormat` (or legacy `init.defaultRefFormat`) to `reftable` with `git config --global`/`--system`, and the checkout has no explicit `ref-storage-format`/`ref-format` input;
- the job runs on a standard hosted Linux or macOS runner (windows, self-hosted, containers and disabled jobs are skipped).

One warning is emitted per job, capped at three per workflow.

## Version behavior

`actions/checkout` v2.7.0 through v7.0.1 all initialize the repository with plain `git init` and copy the runner's `~/.gitconfig` into a temporary global config before running Git; v6+ only adds an optional `--object-format=sha256` flag. A pre-checkout `git config --global` setting therefore applies across those majors. Future or older action majors may change this and are skipped.

## Suggested action

Before `actions/checkout`, configure reftable for newly initialized repositories (Git 2.45+):

```yaml
- run: |
    git config --global init.defaultRefStorageFormat reftable
    git config --global init.defaultRefFormat reftable
- uses: actions/checkout@v7
```

Git 2.54+ uses `init.defaultRefStorageFormat`; older Git uses `init.defaultRefFormat`, so setting both covers runners on either name. Keep `fetch-depth: 0` only when full history is actually needed. Verify `git --version` is 2.45+ and that downstream Git tooling supports reftable.

## Verification

Compare checkout time, ref update time and subsequent git operations with and without reftable on the same runner and repository, and verify fetch/status/log integrity. Reftable offers no benefit when refs are few or the checkout is shallow.

## What the scanner does

Ref count is measured in the local repository being analyzed with one cached `git for-each-ref` call; git failures or missing `.git` abstain. A shallow CI checkout can under-report refs. Configuration hidden inside external actions or scripts is not recognized.
