# prefer-native-arm-runner-over-qemu

Detects Docker image builds that target ARM through QEMU emulation in GitHub Actions.

This rule looks for:

- `docker/setup-qemu-action`
- a visible Docker build step in the same job
- `docker/build-push-action`, `useblacksmith/build-push-action`, and
  `depot/build-push-action` / `depot/bake-action` are recognized
- literal `docker build` / `docker buildx build` / `depot build` / `depot bake`
  steps with `--platform` are recognized
- ARM targets such as `linux/arm64`; `depot-ubuntu-*-arm` and `depot-macos-*`
  runners count as native Arm runners

On a job whose builds go through Depot, the suggestion changes: Depot routes
each requested platform to a native builder, so `docker/setup-qemu-action` is
likely redundant. Depot does not explicitly say QEMU setup is unnecessary; the
advice is conditional on every build in the job using Depot without
`buildx-fallback`; a plain Docker action, `docker build`, `docker compose build`
(even with `-f`/`--profile` flags), `docker-compose build`, or Buildx build keeps
the generic advice. See
[Depot Arm containers](https://depot.dev/docs/container-builds/how-to-guides/arm-containers)
and [runner types](https://depot.dev/docs/github-actions/runner-types).

Jobs whose builds all use Namespace Remote Builders are skipped. The separate
`namespace-redundant-qemu-setup` rule handles those jobs and recommends removing
the QEMU step instead of switching to an arm64 runner, because Namespace builds
requested platforms natively. Jobs with `nscloud-no-remote-builders`,
`nscloud-in-runner-builder`, a `docker buildx use default` step, a
`docker/setup-buildx-action` step (which replaces the remote builder), or a
non-build QEMU consumer such as `docker run --platform` keep this rule's generic
advice; the Namespace rule stays silent there because the QEMU setup may be
required.

Why it matters:

- Docker documents QEMU emulation as the easiest way to get started, but notes that it can be much slower than native builds for compute-heavy work such as compilation and compression.
- If a workflow mainly builds ARM images, native arm64 runners are often faster and more reliable.
- If a workflow builds both `amd64` and `arm64`, native nodes or per-platform split builds can avoid emulation bottlenecks.

Severity guidance:

- `warning`: ARM-only builds such as `linux/arm64`
- `suggestion`: mixed multi-platform builds such as `linux/amd64,linux/arm64`

What to do:

- For ARM-only image builds, prefer a native arm64 runner when practical.
- For multi-platform image builds, consider native Buildx nodes, per-platform split builds, or cross-compilation instead of relying on QEMU alone.

This rule is advisory. QEMU can still be the simplest choice when a single multi-platform build invocation is more important than raw build speed.
