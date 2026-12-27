# prefer-linux-cross-compile-for-apple-build

Flags hosted macOS jobs that only cross-build or check Apple targets where a Linux runner can run the same toolchain step.

## Why it matters

GitHub-hosted macOS runners have lower concurrency and higher per-minute pricing than Linux runners. When a job only compiles or checks an Apple target and does not execute macOS binaries, use macOS SDK frameworks, run native tests, or sign/notarize/package an app, the job may not need a macOS runner. Go can cross-compile with `CGO_ENABLED=0`, Rust `cargo check` does not link, and simple Blood builds can target macOS from another host. For C-linked builds, Zig can act as a C cross-compiler/linker when Apple SDK frameworks are not required. Savings depend on queue time, runner pricing and toolchain compatibility.

## What it flags

A warning when all of these visible conditions hold:

- the job runs on standard GitHub-hosted macOS runners (every statically expanded matrix leg is a standard macOS label), without self-hosted/external labels or containers;
- conditions (`if:`) are allowed when all visible steps are still cross-target checks; statically disabled jobs/steps are ignored; matrix legs with non-macOS runners or unresolved targets are conservatively skipped;
- the job has visible cross-target evidence: Go `go build` with `GOOS=darwin`, explicit `GOARCH` and `CGO_ENABLED=0` (including numeric YAML env values); Rust `cargo check`/`cargo clippy`/`cargo rustc` with an Apple target including `*-apple-ios-macabi` (with `+toolchain`, leading cargo options, and targets resolved from step/job/workflow env, shell assignments or literal matrix values); or Blood `build --target macos-*`/`*-apple-darwin`;
- every visible command is neutral setup (`cargo fetch`/`cargo fmt`, `rustup target add`/`rustup target install`/`rustup show`/`update`/`toolchain install` with optional `+toolchain`, simple shell conditions, read-only setup utilities), a supported cross-platform setup/download/cache action, or the cross-target build/check itself — no tests, cargo build, untargeted cargo check/clippy/rustc on the macOS host, native run, Xcode, Swift/Objective-C, brew, codesign, notarization, packaging, local composite actions, opaque shell scripts or command substitutions.

Statically disabled jobs and steps are ignored. One warning is emitted per job.

## Suggested action

Try moving the cross-target build/check to a Linux runner using the language toolchain's cross-compile support; for C-linked Rust or similar toolchains, evaluate Zig as the C compiler/linker only if no Apple SDK frameworks are needed. Keep macOS jobs for executing binaries/tests, signing, notarization, and packaging. Preserve artifact names, target triples, feature flags and outputs.

## Verification

Compare queue time, job duration and runner cost on Linux vs macOS for the same commit. Verify the produced artifact format and architecture with `file`, `llvm-objdump`/`otool`, and run it on a macOS verification job before keeping the change. Do not assume cross-compilation succeeds for hidden SDK or framework dependencies.

## What the scanner does

This is intentionally a narrow warning based on visible workflow commands. Builds where `make`, CMake, package scripts, custom actions or composite actions hide the real toolchain are left to manual review and are not flagged. Cross-platform setup actions such as `actions/download-artifact` or `actions/setup-node` are allowed because they do not perform macOS-only work. The rule does not prove that a repository has no hidden macOS dependency or that a Linux runner is cheaper for a particular account.
