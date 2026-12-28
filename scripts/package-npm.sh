#!/usr/bin/env bash
set -euo pipefail

root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bin_dir="${BIN_DIR:-$root_dir/dist/npm-bins}"
out_dir="${OUT_DIR:-$root_dir/dist/npm}"
version="${VERSION:-}"

if [[ "$out_dir" != /* ]]; then
  out_dir="$(pwd)/$out_dir"
fi

if [[ -z "$version" ]]; then
  version="$(sed -n '/^fn cli_version()/,/}/ s/^[[:space:]]*"\([^"]*\)".*/\1/p' "$root_dir/src/cli.blood" | head -n 1)"
fi
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "[npm] invalid or missing version: '$version'" >&2
  exit 1
fi

platforms=(
  "darwin-arm64:ci-perf-lint"
  "linux-arm64:ci-perf-lint"
  "linux-x64:ci-perf-lint"
  "win32-arm64:ci-perf-lint.exe"
  "win32-x64:ci-perf-lint.exe"
)

package_dir="$out_dir/ci-perf-lint"
rm -rf "$package_dir"
mkdir -p "$package_dir/bin/native"

cp "$root_dir/npm/bin/ci-perf-lint.js" "$package_dir/bin/ci-perf-lint.js"
chmod +x "$package_dir/bin/ci-perf-lint.js"

for entry in "${platforms[@]}"; do
  platform="${entry%%:*}"
  binary="${entry##*:}"
  source_path="$bin_dir/$platform/$binary"
  if [[ ! -s "$source_path" ]]; then
    stem="${binary%.exe}"
    ext="${binary#"$stem"}"
    artifact_path="$bin_dir/$platform/${stem}-${platform}${ext}"
    if [[ -s "$artifact_path" ]]; then
      source_path="$artifact_path"
    fi
  fi
  if [[ ! -s "$source_path" ]]; then
    echo "[npm] missing $(basename "$binary") for $platform in $bin_dir/$platform" >&2
    exit 1
  fi
  mkdir -p "$package_dir/bin/native/$platform"
  cp "$source_path" "$package_dir/bin/native/$platform/$binary"
  chmod +x "$package_dir/bin/native/$platform/$binary"
done

cp "$root_dir/README.md" "$package_dir/README.md"
cp "$root_dir/LICENSE" "$package_dir/LICENSE"

cat > "$package_dir/package.json" <<EOF
{
  "name": "ci-perf-lint",
  "version": "$version",
  "description": "Static analysis tool for CI workflow performance",
  "license": "MIT",
  "type": "module",
  "bin": {
    "ci-perf-lint": "./bin/ci-perf-lint.js"
  },
  "files": [
    "bin",
    "README.md",
    "LICENSE"
  ],
  "repository": {
    "type": "git",
    "url": "git+https://github.com/yoshi-taka/ci-perf-lint.git"
  }
}
EOF

bun "$root_dir/scripts/check-package-contents.ts" "$package_dir" "$version"

echo "[npm] staged ci-perf-lint@$version at $package_dir"
echo "[npm] platforms: darwin-arm64 linux-arm64 linux-x64 win32-arm64 win32-x64"
