#!/usr/bin/env bash
set -euo pipefail

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
blood_bin="${BLOOD_BIN:-blood}"
out_dir="${OUT_DIR:-$root_dir/dist}"
target="${TARGET:-}"
sign_key="${SIGN_KEY:-}"
minisign_key="${MINISIGN_KEY:-}"
signing_command="${SIGNING_COMMAND:-}"
require_signing="${REQUIRE_SIGNING:-0}"

if [[ "$out_dir" != /* ]]; then
  out_dir="$(pwd)/$out_dir"
fi
mkdir -p "$out_dir"
cd "$root_dir"
bin_path="$out_dir/ci-perf-lint"
rm -f "$bin_path"

build_args=(build --release --lto full --strip-blame -o "$bin_path")
if [[ -n "$target" ]]; then
  build_args+=(--target "$target")
fi

echo "[package] building release binary with $blood_bin${target:+ (target $target)}"
"$blood_bin" "${build_args[@]}"
if [[ ! -s "$bin_path" ]]; then
  echo "[package] build did not produce $bin_path" >&2
  exit 1
fi

detect_platform() {
  local t="$1"
  case "$t" in
    x86_64-unknown-linux-gnu) echo "linux-x86_64" ;;
    aarch64-unknown-linux-gnu) echo "linux-arm64" ;;
    x86_64-apple-darwin) echo "darwin-x86_64" ;;
    aarch64-apple-darwin) echo "darwin-arm64" ;;
    x86_64-pc-windows-msvc) echo "windows-x86_64" ;;
    aarch64-pc-windows-msvc) echo "windows-arm64" ;;
    *) echo "${t//[^A-Za-z0-9._-]/_}" ;;
  esac
}

if [[ -n "${PLATFORM:-}" ]]; then
  platform="$PLATFORM"
elif [[ -n "$target" ]]; then
  platform="$(detect_platform "$target")"
else
  os="$(uname -s | tr '[:upper:]' '[:lower:]')"
  arch="$(uname -m)"
  case "$arch" in
    arm64|aarch64) arch="arm64" ;;
    x86_64|amd64) arch="x86_64" ;;
  esac
  platform="${os}-${arch}"
fi

if [[ -n "${VERSION:-}" ]]; then
  version="$VERSION"
elif [[ -z "$target" ]]; then
  version="$("$bin_path" --version | head -n 1 | tr -d '\r')"
else
  # Cross-compiled binaries may not be runnable on the build host; read the
  # pinned CLI version from source unless VERSION is provided.
  version="$(sed -n '/^fn cli_version()/,/}/ s/^[[:space:]]*"\([^"]*\)".*/\1/p' "$root_dir/src/cli.blood" | head -n 1)"
fi
if [[ -z "$version" ]]; then
  echo "[package] failed to determine binary version" >&2
  exit 1
fi

archive="ci-perf-lint-${version}-${platform}.tar.gz"
tar -czf "$out_dir/$archive" -C "$out_dir" ci-perf-lint
rm -f "$out_dir/$archive.sha256" "$out_dir/$archive.sig" "$out_dir/$archive.minisig"

hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

archive_hash="$(hash_file "$out_dir/$archive")"
printf '%s  %s\n' "$archive_hash" "$archive" > "$out_dir/$archive.sha256"
printf '%s  %s\n' "$archive_hash" "$archive" > "$out_dir/SHA256SUMS"

signature=""
if [[ -n "$sign_key" ]]; then
  if ! command -v openssl >/dev/null 2>&1; then
    echo "[package] SIGN_KEY set but openssl is unavailable" >&2
    exit 1
  fi
  openssl dgst -sha256 -sign "$sign_key" -out "$out_dir/$archive.sig" "$out_dir/$archive"
  signature="$archive.sig"
elif [[ -n "$minisign_key" ]]; then
  if ! command -v minisign >/dev/null 2>&1; then
    echo "[package] MINISIGN_KEY set but minisign is unavailable" >&2
    exit 1
  fi
  minisign -S -s "$minisign_key" -m "$out_dir/$archive" -x "$out_dir/$archive.minisig"
  signature="$archive.minisig"
elif [[ -n "$signing_command" ]]; then
  "$signing_command" "$out_dir/$archive"
  if [[ -f "$out_dir/$archive.sig" ]]; then
    signature="$archive.sig"
  elif [[ -f "$out_dir/$archive.minisig" ]]; then
    signature="$archive.minisig"
  else
    echo "[package] SIGNING_COMMAND did not create a known signature file" >&2
    exit 1
  fi
elif [[ "$require_signing" == "1" ]]; then
  echo "[package] REQUIRE_SIGNING=1 but no signing configuration was provided" >&2
  exit 1
fi

{
  printf '{\n'
  printf '  "name": "ci-perf-lint",\n'
  printf '  "version": "%s",\n' "$version"
  printf '  "platform": "%s",\n' "$platform"
  if [[ -n "$target" ]]; then
    printf '  "target": "%s",\n' "$target"
  fi
  printf '  "archive": "%s",\n' "$archive"
  printf '  "sha256": "%s",\n' "$archive_hash"
  printf '  "signature": "%s"\n' "$signature"
  printf '}\n'
} > "$out_dir/release-manifest.json"

if [[ -z "$target" ]]; then
  smoke="$("$bin_path" --version | head -n 1 | tr -d '\r')"
  if [[ "$smoke" != "$version" ]]; then
    echo "[package] smoke test version mismatch: $smoke != $version" >&2
    exit 1
  fi
else
  echo "[package] skipping host smoke test for cross target $target"
fi

echo "[package] built $out_dir/$archive"
echo "[package] checksum $out_dir/$archive.sha256"
echo "[package] manifest $out_dir/release-manifest.json"
if [[ -n "$signature" ]]; then
  echo "[package] signature $out_dir/$signature"
fi
echo "[package] version $version ($platform)"
