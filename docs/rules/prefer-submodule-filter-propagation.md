# prefer-submodule-filter-propagation

Warns when `actions/checkout` sets an explicit partial-clone `filter` together with `submodules: true` or `submodules: recursive`.

## Why it matters

`actions/checkout` applies `--filter=<filter>` to the parent repository fetch, but current versions do not pass that filter to `git submodule update` (actions/checkout#1714; PR #2508 is still open). Submodules are fetched with `git submodule update --init --force` plus optional `--depth` and `--recursive`, so their blobs are still cloned in full. The parent repository benefits from the partial clone, while submodule transfer can remain large. Git 2.36+ supports passing a filter to `git submodule update`.

## What it flags

A warning in strict and exploratory modes when all of these hold:

- the job runs on a standard GitHub-hosted Linux or macOS runner without a container (self-hosted, external, Windows, containers, reusable-workflow calls and unresolved runner expressions are skipped);
- the job is not statically disabled;
- an enabled `actions/checkout` step uses a verified major version (v2 through v7; v1, unknown/future majors and unannotated commit-SHA pins are skipped; SHA pins with a trailing `# vN` comment use that major);
- the checkout has an **explicit** non-empty `filter` input (for example `filter: blob:none` or `filter: blob:limit=1m`);
- the checkout sets `submodules: true` or `submodules: recursive`.

An implicit filter auto-selected by `actions/checkout` when `sparse-checkout` is set without a `filter` input does **not** count. `filter` combined with `sparse-checkout` is still flagged when the filter input is explicit. `submodules: false`, absent submodules and dynamic expressions are skipped. One warning is emitted per job, capped at three per workflow.

## Version behavior

`filter` propagation to submodules is tied to the checkout implementation. The rule reuses the verified `actions/checkout` v2.7.0 through v7.0.1 version range: v1 and unknown future majors are skipped until their behavior is verified, so shell-only workarounds are not suggested for versions whose submodule handling may differ.

## Suggested action

Track or upgrade `actions/checkout` when PR #2508 lands, or disable the checkout `submodules` input and run the submodule update manually after checkout with the same filter:

```yaml
- uses: actions/checkout@v7
  with:
    filter: blob:none
- run: git submodule update --init --recursive --filter=blob:none
```

Only use the manual path when the runner has Git 2.36+ and authentication, token persistence, LFS and recursive/depth semantics are handled. Preserve `fetch-depth` and existing submodule behavior.

## Verification

Compare checkout step duration, transferred data and total job time between `actions/checkout` submodules and a manual filtered `git submodule update` on the same runner and repository, and confirm every submodule is checked out at the expected commit with working authentication.

## What the scanner does

The rule reads only visible workflow YAML inputs on `actions/checkout` steps and follows existing Blood checkout rule gating for disabled/reusable jobs, containers, standard hosted runners and checkout major versions. Configuration hidden in external actions, scripts or the runner image is not recognized. Real-world examples seen with explicit filters and submodules include `d2lang/d2` (`.github/workflows/npm-nightly.yml`), `beyond-all-reason/Beyond-All-Reason` (`type_check.yml`), `openedges/pkl-rs` (`ci.yml`), `listenbox/client` (`ci.yaml`), `EspressoSystems/espresso-network` (`verify-proposals.yml`) and `bluerobotics/cockpit` (`ci.yml`).
