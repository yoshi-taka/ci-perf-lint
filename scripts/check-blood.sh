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
  lint_json="$(mktemp "${TMPDIR:-/tmp}/blood-lint.XXXXXX")"
  trap 'rm -f "$lint_json"' EXIT
  lint_rc=0
  "$blood_bin" lint --json >"$lint_json" 2>&1 || lint_rc=$?
  gate_rc=0
  bun -e '
    const fs = require("fs");
    const report = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    for (const f of report.findings ?? []) {
      const s = f.span ?? {};
      console.error(`${s.file ?? "?"}:${s.line ?? 0}:${s.col ?? 0}: ${f.severity} lint[${f.rule}]: ${f.message}`);
    }
    const total = (report.errors ?? 0) + (report.warnings ?? 0) + (report.advice ?? 0);
    if (total > 0) {
      console.error(`blood lint: ${report.errors ?? 0} error(s), ${report.warnings ?? 0} warning(s), ${report.advice ?? 0} advice(s)`);
    }
    process.exit(total > 0 ? 1 : 0);
  ' "$lint_json" >&2 || gate_rc=$?
  if [ "$lint_rc" -ne 0 ] || [ "$gate_rc" -ne 0 ]; then
    if [ "$gate_rc" -eq 0 ]; then
      cat "$lint_json" >&2
    fi
    exit 1
  fi
  echo "ok: blood lint"
fi
