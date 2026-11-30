# namespace-redundant-buildx-setup

Flags a local `docker/setup-buildx-action` that overrides the Remote Builder already configured on a Namespace runner. Reported as a warning in default strict mode.

## Why it matters

Namespace runners configure Remote Builders by default. Namespace documents that
running `docker/setup-buildx-action` overwrites that configuration and prevents the
Remote Builder from being used. The build then runs locally on the runner instead
of using distributed compute and the shared layer cache. Removing the step is a
one-line change when a local builder was not intentional.

References:

- [Namespace: Optimizing Docker build performance](https://namespace.so/docs/solutions/github-actions/docker-builds.md)
- [Namespace: Docker builders](https://namespace.so/docs/solutions/docker-builders/index.md)

## What it flags

A job on a static Namespace runner (`namespace-profile-*` or an `nscloud-ubuntu-*`,
`nscloud-windows-*` or `nscloud-macos-*` machine label) that contains both:

- `docker/setup-buildx-action@`, and
- a Docker image build (`docker/build-push-action`, `docker/bake-action`,
  `docker build` or `docker buildx build` / `bake`).

Findings consolidate to one per job.

Not flagged:

- `nscloud-no-remote-builders` or `nscloud-in-runner-builder` on the job; these
  explicitly request a local or in-runner builder.
- A `docker buildx use default` step; the local builder is then intentional.
- A `namespacelabs/nscloud-setup-buildx-action` step; that is the Namespace
  replacement, not the Docker action.
- Runner labels containing `${{ ... }}`, jobs without a visible build, reusable
  workflow jobs, and non-Namespace runners. Companion labels alone do not prove a
  Namespace runner.

## Suggested action

Remove the `docker/setup-buildx-action` step and let the Namespace runner use its
Remote Builder. Keep the step only when Remote Builders were deliberately disabled
or a locally configured builder is required. Do not change image tags, platforms,
push settings or other build steps.

## Verification

Compare warm build duration, cache reuse and push time before and after removal.
Confirm that image tags, target platforms, publication and any intentionally local
build path are unchanged, and that the build still uses the expected builder.

## What the scanner does

Runner evidence and the opt-out labels are read from literal `runs-on` entries.
Shell evidence comes from command positions only, so a printed
`docker/setup-buildx-action` example or a commented command is not treated as a
build. Expression-based labels and unresolved configuration are left alone.
