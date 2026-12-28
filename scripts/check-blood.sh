#!/usr/bin/env bash
set -euo pipefail

mode="${1:-all}"
case "$mode" in
  check|lint|all) ;;
  *)
    echo "usage: $0 [check|lint|all]" >&2
    exit 2
    ;;
esac

find_blood() {
  if [ -n "${BLOOD_BIN:-}" ] && [ -x "$BLOOD_BIN" ]; then
    printf '%s\n' "$BLOOD_BIN"
    return 0
  fi
  if command -v blood >/dev/null 2>&1; then
    command -v blood
    return 0
  fi
  for candidate in "${HOME:-}/.blood/bin/blood" "${HOME:-}/.local/blood/blood"; do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

if ! blood_bin="$(find_blood)"; then
  echo "blood not found (install Blood or set BLOOD_BIN)" >&2
  exit 127
fi

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/blood"

if [ "$mode" = "check" ] || [ "$mode" = "all" ]; then
  "$blood_bin" check --all-errors
fi

if [ "$mode" = "lint" ] || [ "$mode" = "all" ]; then
  lint_log="$(mktemp "${TMPDIR:-/tmp}/blood-lint.XXXXXX")"
  trap 'rm -f "$lint_log"' EXIT
  if "$blood_bin" lint >"$lint_log" 2>&1; then
    echo "ok: blood lint"
  else
    cat "$lint_log" >&2
    exit 1
  fi
fi
