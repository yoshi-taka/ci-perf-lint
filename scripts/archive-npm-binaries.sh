#!/usr/bin/env bash
# Archive the exact executables staged by package-npm.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
native="${NATIVE_DIR:-dist/npm/ci-perf-lint/bin/native}"
out="${ARCHIVE_DIR:-dist/release}"
[[ "${VERSION:?expected VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
mkdir -p "$out"
archives=()
for platform in linux-x64 linux-arm64 darwin-arm64 win32-x64 win32-arm64; do
  binary=ci-perf-lint
  if [[ "$platform" == win32-* ]]; then binary+=.exe; fi
  [[ -s "$native/$platform/$binary" && -x "$native/$platform/$binary" ]]
  label="${platform/win32/windows}"
  archive="ci-perf-lint-$VERSION-${label/x64/x86_64}.tar.gz"
  tar -czf "$out/$archive" -C "$native/$platform" "$binary"
  archives+=("$archive")
done
cd "$out"
if command -v sha256sum >/dev/null; then
  sha256sum "${archives[@]}" > SHA256SUMS
else
  shasum -a 256 "${archives[@]}" > SHA256SUMS
fi
