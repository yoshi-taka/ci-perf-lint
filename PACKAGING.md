# Packaging and distribution

The Blood package produces standalone native executables. Release archives and
the `ci-perf-lint` npm package are built from the same binaries.
The release build is self-contained (`ci-perf-lint --version`).

Stable tag builds use `scripts/archive-npm-binaries.sh` to attach all five
platform archives and `SHA256SUMS` to GitHub Releases. The standalone build
below also supports signing and per-archive metadata.

## Build an archive

```sh
BLOOD_BIN=/path/to/blood scripts/package-release.sh
```

Outputs under `dist/` (override with `OUT_DIR`):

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

## npm package

The published `ci-perf-lint` npm package bundles native release binaries for:

- `darwin-arm64`
- `linux-arm64`
- `linux-x64`
- `win32-arm64`
- `win32-x64`

`npm/bin/ci-perf-lint.js` selects the binary for the current platform and forwards
all arguments and the exit status, so `npx ci-perf-lint` and `bunx ci-perf-lint`
invoke the same native CLI without extra flags. The ESM launcher resolves its
directory with Bun's `import.meta.dir` and uses `Bun.spawnSync` directly when
running under Bun; the Node fallback lazily imports `node:url`, `node:path`, and
`node:child_process` and resolves via `fileURLToPath(import.meta.url)`. The
launcher is smoke-tested under both Node and Bun.

Stage the package with the binaries arranged under `dist/npm-bins/<platform>/`:

```sh
scripts/package-npm.sh
```

Outputs `dist/npm/ci-perf-lint/`. For the lowest startup overhead, invoke the
bundled native binary directly; the JS launcher avoids loading Node modules
when it runs under Bun. The package version comes from `src/cli.blood`
(use `node scripts/release-version.mjs set <version>` to keep the CLI, SARIF
version, and SARIF test in sync). The script packs the staged package and runs
`scripts/check-package-contents.ts` to verify the file list, manifest, launcher
shebang, native binaries, and README link/examples constraints. Publishing is
handled by `.github/workflows/publish.yml`; see
[docs/publishing.md](docs/publishing.md).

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

Distribution builds release archives under `dist/`; do not commit
generated `dist/` artifacts.

## CI build verification

All five distribution binaries are built on Linux. The CI matrix runs
Blood 0.0.26 checks, lint, tests, release builds and CLI smoke tests on
native Linux x64 and arm64. CI and publishing share two composite actions:

- `.github/actions/cross-macos` uses Zig 0.17.1 and checks for Mach-O arm64.
  Only this target uses `--lto off`: Zig's Mach-O linker rejects Clang LTO.
- `.github/actions/cross-windows` prepares Clang, LLD and xwin once, builds
  both Windows targets with full LTO and checks the PE architecture of each.
  Windows arm64 remains experimental and is not executed in CI.

`windows-2025` downloads the x64 artifact in CI and before publication.
The optional `workflow_dispatch` input `macos=true` runs the macOS artifact
on `macos-latest`. These jobs run `scripts/smoke-binary.mjs` to check version,
self-audit, nested GitLab includes and workspace package discovery. They do
not install a compiler or run the full Blood unit suite. In particular,
Blood 0.0.26 cannot create the native Windows symlink fixtures used by
some of the filesystem tests.
