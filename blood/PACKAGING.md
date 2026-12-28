# Packaging and distribution

The Blood package produces a standalone executable rather than an npm package.
The release build is self-contained (`ci-perf-lint --version`).

## Build an archive

```sh
BLOOD_BIN=/path/to/blood scripts/package-release.sh
```

Outputs under `blood/dist/` (override with `OUT_DIR`):

- `ci-perf-lint` — release executable
- `ci-perf-lint-<version>-<os>-<arch>.tar.gz` — distributable archive
- `ci-perf-lint-<version>-<os>-<arch>.tar.gz.sha256` — checksum
- `SHA256SUMS` — checksum manifest
- `release-manifest.json` — version/platform/archive/hash/signature metadata

The script builds with `blood build --release --lto full --strip-blame`, verifies the host `--version`
(or reads the pinned version for cross targets), creates the archive and
checksums, and runs a version smoke check. Release already uses `-O3`; no
`--opt` override is needed. Optional local PGO can be passed through Blood's
`BLOOD_PGO_GENERATE=DIR` / `BLOOD_PGO_USE=merged.profdata` environment knobs.

### Cross-compilation targets

Set `TARGET` to pass `--target` to `blood build`. The platform label and
version fallback are derived automatically; `PLATFORM` and `VERSION` can
override them:

```sh
TARGET=x86_64-unknown-linux-gnu BLOOD_BIN=/path/to/blood scripts/package-release.sh
```

Cross-compiled outputs skip the host smoke test and rely on the target
toolchain. Platform labels: `linux-x86_64`, `linux-arm64`, `darwin-x86_64`,
`darwin-arm64`, `windows-x86_64`, `windows-arm64`.

### Signing

Signing is optional unless `REQUIRE_SIGNING=1`:

- `SIGN_KEY=/path/to/private.pem` — OpenSSL SHA-256 signature
  (`<archive>.sig`)
- `MINISIGN_KEY=/path/to/minisign.key` — minisign signature
  (`<archive>.minisig`)
- `SIGNING_COMMAND=/path/to/signer` — custom hook receiving the archive path;
  it must write `<archive>.sig` or `<archive>.minisig`

## Verification

```sh
scripts/verify-release.sh dist/ci-perf-lint-<version>-<os>-<arch>.tar.gz
VERIFY_KEY=/path/to/public.pem scripts/verify-release.sh dist/ci-perf-lint-<version>-<os>-<arch>.tar.gz
```

The verifier checks the checksum, `SHA256SUMS`, manifest reference, and
OpenSSL/minisign signatures when present. It refuses to silently ignore a
present signature without the corresponding verification key.

```sh
blood check
blood test
blood build --release --lto full --strip-blame -o /tmp/ci-perf-lint
/tmp/ci-perf-lint --version
```

Distribution builds release archives under `blood/dist/`; do not commit
generated `dist/` artifacts.

## CI build verification

`.github/workflows/ci.yml` has a `blood` matrix job that installs the pinned
Blood `0.0.25` toolchain and runs native checks on Linux x86_64
(`ubuntu-24.04`) and Linux arm64 (`ubuntu-24.04-arm`), plus a Windows x86_64
job on `windows-2025` (pinned LLVM 21.1.8, PowerShell installer). All jobs run
`blood pkg fetch` (to verify and materialize locked dependencies into the
compiler cache), then `blood check`, `blood test` (Linux/Windows),
`blood build --release --lto full --strip-blame`, and a `--version` + workflow-only self-audit smoke run. `--strip-blame` removes the `__blood_loc` and `__blood_blame` sections (source paths/line metadata), trimming the release binary by about 0.82 MB on macOS arm64.

The macOS arm64 job (`macos-latest`) is build-test only and opt-in via
`workflow_dispatch` input `macos=true`: GitHub-hosted macOS arm64 standard
runners are capacity-constrained and repeatedly cancel after the 15-minute
queue wait. Run the macOS verification locally or enable that input when a
runner is available. The Linux toolchain is cached under `~/.blood`, the
Windows toolchain under `D:\blood-toolchain`.

Supported release matrix is native Linux x86_64/arm64 and Windows x86_64
(plus opt-in local/CI macOS arm64 verification). Cross-compilation is not
required for CI: each supported platform builds its own binary on its runner.
Optional `TARGET` cross-compilation still requires a target linker and sysroot
(e.g. `lld`/mold and glibc/musl or `xwin`); experimental Zig/xwin CI jobs are
intentionally not part of the supported matrix.
