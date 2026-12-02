# namespace-redundant-qemu-setup

Flags QEMU setup in a job whose Docker builds all use Namespace Remote Builders, which build requested platforms natively. Reported as a warning in default strict mode.

## Why it matters

Namespace Remote Builders build multi-platform images natively, so QEMU emulation
is not needed for builds that go through them. `docker/setup-qemu-action` still
installs and configures an emulator before the build starts, adding setup time
that produces no benefit for those builds. Removing it is safe only when no other
step in the job relies on QEMU.

References:

- [Namespace: Optimizing Docker build performance](https://namespace.so/docs/solutions/github-actions/docker-builds.md)
- [Namespace: Runner labels and Remote Builders](https://namespace.so/docs/reference/github-actions/runner-configuration.md)

## What it flags

A job on a static Namespace runner that contains `docker/setup-qemu-action@`
and a Docker image build (`docker/build-push-action`, `docker/bake-action`,
command-position `docker build` or `docker buildx build|bake`), with all of:

- Remote Builders not disabled by `nscloud-no-remote-builders`,
- no `nscloud-in-runner-builder` label,
- no `docker buildx use default` step and no `docker/setup-buildx-action` step, and
- no other step needing emulation (`qemu-system-*`, `qemu-img`, `qemu-ga`,
  `.qcow2`, a command-position `qemu-*` invocation, or `docker run --platform`).

Findings consolidate to one per job.

Not flagged:

- A job with no Docker build, a reusable-workflow job, expression-based runner
  labels, companion labels without a machine/profile label, and non-Namespace
  runners.
- A job with a local or in-runner builder, one that sets up a local builder with
  `docker/setup-buildx-action`, or one that explicitly switches back to the
  default buildx builder.
- A job with a non-Docker QEMU consumer or a `docker run --platform` step, which
  may need emulation for tests or virtual machines.

## Suggested action

Remove the `docker/setup-qemu-action` step when every Docker build in the job
uses Namespace Remote Builders. Keep it for a local build path or another step
that genuinely needs QEMU. Do not change build platforms, tags or push settings.

## Verification

Compare setup time and warm multi-platform build duration before and after.
Confirm that the same platforms are published, that publication and required
checks are unchanged, and that any non-Docker QEMU consumer still runs.
