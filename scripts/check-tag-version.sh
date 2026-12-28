#!/usr/bin/env bash
set -euo pipefail

# pre-push hook: check that any v* tag being pushed matches the Blood CLI version

while read -r local_ref local_obj remote_ref remote_obj; do
  case "$local_ref" in
    refs/tags/v*)
      tag_ver="${local_ref#refs/tags/v}"
      cli_ver="$(git show "$local_obj:blood/src/cli.blood" 2>/dev/null \
        | awk '/^fn cli_version\(\)/{found=1; next} found && /"[0-9]+\.[0-9]+\.[0-9]+"/{gsub(/[^0-9.]/, "", $0); print; exit}')"
      if [ "$tag_ver" != "$cli_ver" ]; then
        echo "ERROR: tag v$tag_ver but blood/src/cli.blood version is $cli_ver"
        echo "  tag commit: $local_obj"
        echo "  fix: update blood/src/cli.blood version to $tag_ver on this commit, then retag"
        exit 1
      fi
      ;;
  esac
done
