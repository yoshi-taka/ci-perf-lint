#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <ci-perf-lint-<version>-<platform>.tar.gz>" >&2
  exit 2
fi

archive="$1"
if [[ ! -f "$archive" ]]; then
  echo "[verify] missing archive: $archive" >&2
  exit 1
fi

base="$(basename "$archive")"
dir="$(cd "$(dirname "$archive")" && pwd)"
checksum_file="$dir/$base.sha256"
if [[ ! -f "$checksum_file" ]]; then
  echo "[verify] missing checksum file: $checksum_file" >&2
  exit 1
fi

expected="$(awk '{print $1}' "$checksum_file")"
if command -v sha256sum >/dev/null 2>&1; then
  actual="$(sha256sum "$archive" | awk '{print $1}')"
else
  actual="$(shasum -a 256 "$archive" | awk '{print $1}')"
fi
if [[ -z "$expected" || "$expected" != "$actual" ]]; then
  echo "[verify] checksum mismatch for $base: expected $expected, got $actual" >&2
  exit 1
fi

if [[ -f "$dir/SHA256SUMS" ]]; then
  if ! grep -q "  $base\$" "$dir/SHA256SUMS"; then
    echo "[verify] $base is not listed in SHA256SUMS" >&2
    exit 1
  fi
fi

if [[ -f "$archive.sig" ]]; then
  if [[ -z "${VERIFY_KEY:-}" ]]; then
    echo "[verify] signature present; set VERIFY_KEY to verify $archive.sig" >&2
    exit 1
  fi
  if ! command -v openssl >/dev/null 2>&1; then
    echo "[verify] openssl is required to verify $archive.sig" >&2
    exit 1
  fi
  openssl dgst -sha256 -verify "$VERIFY_KEY" -signature "$archive.sig" "$archive" >/dev/null
fi

if [[ -f "$archive.minisig" ]]; then
  if [[ -z "${MINISIGN_PUBKEY:-}" ]]; then
    echo "[verify] minisign signature present; set MINISIGN_PUBKEY" >&2
    exit 1
  fi
  if ! command -v minisign >/dev/null 2>&1; then
    echo "[verify] minisign is required to verify $archive.minisig" >&2
    exit 1
  fi
  minisign -Vm "$archive" -x "$archive.minisig" -p "$MINISIGN_PUBKEY" >/dev/null
fi

if [[ -f "$dir/release-manifest.json" ]]; then
  if ! grep -q "\"archive\": \"$base\"" "$dir/release-manifest.json"; then
    echo "[verify] release manifest does not reference $base" >&2
    exit 1
  fi
fi

echo "[verify] ok: $base ($actual)"
