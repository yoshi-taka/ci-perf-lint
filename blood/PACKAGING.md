# Packaging and distribution

The Blood port produces a standalone executable rather than an npm package.
The release build is self-contained and keeps the same CLI version as the
TypeScript package (`ci-perf-lint --version`).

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

The script builds with `blood build --release`, verifies the host `--version`
(or reads the pinned version for cross targets), creates the archive and
checksums, and runs a version smoke check.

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
blood build --release -o /tmp/ci-perf-lint
/tmp/ci-perf-lint --version
```

Distribution does not publish to npm; the existing npm package remains the
TypeScript CLI. Do not commit generated `dist/` artifacts.

## CI build verification

`.github/workflows/ci.yml` has a `blood` matrix job that installs the pinned
Blood `0.0.23` toolchain and runs native checks on macOS arm64 (`macos-latest`),
Linux x86_64 (`ubuntu-24.04`), and Linux arm64 (`ubuntu-24.04-arm`):
`blood check`, `blood test`, `blood build --release`, then `--version` and a
workflow-only self-audit smoke run. The toolchain is cached under `~/.blood`
per OS/architecture/version.
