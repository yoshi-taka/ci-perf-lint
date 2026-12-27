# prefer-parallel-checkout-for-large-checkout

Recommends enabling Git parallel checkout for large repository checkouts on GitHub-hosted runners.

## Why it matters

Git 2.32+ can populate a working tree with multiple `checkout.workers`, but `actions/checkout` does not enable it by default (see [actions/checkout#2635](https://github.com/actions/checkout/issues/2635)). For large repositories on SSD-backed runners, a pre-checkout `git config --global checkout.workers 0` step lets Git choose workers automatically and can shorten working-tree checkout time. The actual gain depends on file count, disk, platform and Git version.

## What it flags

A warning in strict and exploratory modes only when all of these hold:

- the repository has at least 1,000 visible files (large checkout threshold; this keeps ordinary small repositories quiet);
- the job runs on a standard GitHub-hosted Linux or macOS runner (self-hosted, external, Windows and larger/unknown runners are skipped);
- the job contains an enabled `actions/checkout` step;
- no earlier enabled step sets `git config --global checkout.workers` (or `--system`) to `0` or a value >= 2, and the checkout has no explicit future `checkout-workers` input;
- no checkout step configures `sparse-checkout`.

One warning is emitted per job, capped at three per workflow.

## Suggested action

Add a step before `actions/checkout`:

```yaml
- run: git config --global checkout.workers 0
- uses: actions/checkout@v7
```

`0` lets Git choose the worker count; a fixed value >= 2 also enables parallel checkout. Setting `1` disables it. Keep `sparse-checkout` when it already narrows the checkout, and avoid enabling this on Git below 2.32 or platforms where parallel checkout has known issues.

## Verification

Compare the checkout step duration and total job time with and without the config on the same runner and repository, and verify the checkout completes without errors or file differences. Working-tree checkout is what parallelizes; network fetch/LFS time is separate.

## What the scanner does

The large-checkout threshold uses the scanner's visible file inventory. Checkout configuration is detected from visible shell commands and workflow inputs; configuration hidden inside external actions or shell scripts is not recognized and may cause an abstention or miss.
