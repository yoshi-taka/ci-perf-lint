# namespace-unbalanced-runner-shape

Flags a non-standard Linux or Windows Namespace runner shape whose vCPU count or memory is below what the compute units already paid for would provide. Reported as a suggestion in exploratory mode.

## Why it matters

Namespace bills non-standard shapes at the smallest standard shape that contains
them. Compute units are `max(vCPU, RAM GB / 2)`, and standard Linux/Windows
shapes are `1x2`, `2x4`, `4x8`, `8x16`, `16x32` and `32x64`. A `4x32` shape
therefore costs the same 16 units as `16x32` while providing only 4 vCPU, and
an `8x8` shape costs the same 8 units as `8x16` while providing only 8 GB.
Switching to the matching standard shape gives the compute already covered by
the current rate, without increasing the per-minute price.

References:

- [Namespace: Machine shapes and non-standard shapes](https://namespace.so/docs/architecture/compute/machine-shapes.md)
- [Namespace: Billing and limits](https://namespace.so/docs/workspaces/billing-and-limits.md)

## What it flags

A static `nscloud-ubuntu-*` or `nscloud-windows-*` machine label of the form
`nscloud-<os>-<version>-<arch>-<vcpu>x<memory>` where:

- the shape is not already 1 vCPU : 2 GB,
- `max(vCPU, RAM/2)` is one of the standard unit counts above, and
- the matching standard shape provides more of the short resource (vCPU when
  `vCPU` is below the unit count, memory otherwise).

Findings consolidate to one per job, name the recommended shape and state which
resource the current shape is short of.

Not flagged:

- `namespace-profile-*` labels, which do not encode a shape.
- `nscloud-macos-*` and any label or `namespace-features:` entry containing
  `linux-on-apple-silicon`; those platforms have different pricing.
- Shapes needing 64 or more units (high-CPU/high-memory shapes require special
  access and have an extra multiplier), odd memory sizes, and labels containing
  an expression.
- A shape already matching its unit count.

This is a rate-efficiency finding, not a measured speedup. The job may be
memory-bound, and a larger shape can consume more of the workspace concurrency
limit; the advice is advisory and asks for measurement.

## Suggested action

Change only the shape part of the runner label to the recommended standard
shape. Keep the OS, architecture, suffix features, companion labels and all
other workflow steps unchanged.

## Verification

Compare job wall-clock time and unit minutes at the same concurrency setting.
Confirm the job still starts promptly, that platform limits are respected and
that required checks are unchanged.
