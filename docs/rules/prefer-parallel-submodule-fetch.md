# prefer-parallel-submodule-fetch

Warns when a checkout of a repository with multiple submodules fetches those submodules serially.

## Why it matters

`actions/checkout` configures and fetches submodules by running `git submodule update` without `--jobs` and without setting `submodule.fetchJobs`. Git's default `submodule.fetchJobs=1` fetches one submodule at a time. Repositories with two or more submodules can therefore spend unnecessary time in checkout, especially on slow or high-latency networks. The actual gain depends on submodule count, network, server limits and Git version.

## What it flags

A warning in strict and exploratory modes only when all of these hold:

- the repository's root `.gitmodules` declares at least two submodules with paths;
- the job runs on a standard GitHub-hosted Linux or macOS runner without a container (self-hosted, external, Windows, containers, reusable-workflow calls and unresolved runner expressions are skipped; statically known matrix values are expanded and produce a warning when at least one Linux/macOS leg is hosted);
- the job is not statically disabled;
- an enabled `actions/checkout` step sets `submodules: true` or `submodules: recursive`;
- no earlier enabled step sets `git config --global` or `--system` `submodule.fetchJobs` to `0` or a value >= 2, or runs `git submodule update` with `--jobs 0` or `--jobs >= 2`, and the checkout's effective environment does not set `GIT_CONFIG_COUNT` with `GIT_CONFIG_KEY_<n>: submodule.fetchJobs` and a parallel value (or an opaque/dynamic value).

Setting `submodule.fetchJobs` to `1` keeps serial fetching, so it does not suppress the warning. One warning is emitted per job, capped at three per workflow.

## Suggested action

Add a step before `actions/checkout`:

```yaml
- run: git config --global submodule.fetchJobs 0
- uses: actions/checkout@v7
  with:
    submodules: recursive
```

`0` lets Git choose the worker count; a fixed value >= 2 also enables parallel fetching. Alternatively, skip `actions/checkout`'s `submodules` input and run `git submodule update --init --recursive --jobs N` yourself.

## Verification

Compare the checkout step duration and total job time with and without the setting on the same runner and repository, and verify all submodules are checked out at the expected commits without fetch errors. Parallelism helps network-bound submodule fetches; a single submodule or fast local mirror may show little difference.

## What the scanner does

The rule counts submodule sections with `path` entries in the repository root `.gitmodules`. Checkout inputs and configuration commands are read only from visible workflow YAML, including `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_<n>`/`GIT_CONFIG_VALUE_<n>` in workflow, job or checkout env and direct `GITHUB_ENV` writes from earlier steps. Configuration hidden in external actions, scripts, global runner images or inherited Git config is not recognized. A dynamic value such as `${{ env.JOBS }}` is treated conservatively and suppresses the warning.
