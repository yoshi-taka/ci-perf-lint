import path from "node:path";
import type { AnalysisWarning, Diagnostic } from "./types.ts";
import type { RepositoryScanContext } from "./repository-scan-context.ts";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Exact repository-relative paths only: no wildcard or inherited workspace suppression. */
export async function applyReasonedSuppressions(
  context: RepositoryScanContext,
  findings: Diagnostic[],
  warnings: AnalysisWarning[],
): Promise<Diagnostic[]> {
  const manifest = (await context.loadPackageJson()).value;
  const entries = record(manifest?.["ci-perf-lint"]).suppressions;
  if (entries === undefined) {
    return findings;
  }
  if (!Array.isArray(entries)) {
    warnings.push({
      kind: "scan-warning",
      source: "package.json",
      message: "ci-perf-lint.suppressions must be an array; no suppressions applied.",
    });
    return findings;
  }
  const reasons = new Map<string, string>();
  for (const [index, entry] of entries.entries()) {
    const { path: filePath, ruleId, reason } = record(entry);
    if (
      typeof filePath !== "string" ||
      !filePath ||
      filePath.includes("\\") ||
      /[*?[\]{}:\0]/.test(filePath) ||
      path.posix.isAbsolute(filePath) ||
      path.posix.normalize(filePath) !== filePath ||
      filePath.split("/").includes("..") ||
      typeof ruleId !== "string" ||
      !ruleId.trim() ||
      typeof reason !== "string" ||
      !reason.trim()
    ) {
      warnings.push({
        kind: "scan-warning",
        source: "package.json",
        message: `Invalid ci-perf-lint.suppressions[${index}]: an exact relative path, ruleId and nonempty reason are required; entry ignored.`,
      });
      continue;
    }
    reasons.set(JSON.stringify([filePath, ruleId]), reason.trim());
  }
  const counts = new Map<string, number>();
  const active = findings.filter((finding) => {
    const key = JSON.stringify([finding.location.path, finding.ruleId]);
    if (!reasons.has(key)) {
      return true;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return false;
  });
  for (const [key, count] of counts) {
    const [filePath, ruleId] = JSON.parse(key) as [string, string];
    warnings.push({
      kind: "refiner-effect",
      source: filePath,
      message: `Suppressed ${count} ${ruleId} finding(s): ${reasons.get(key)}`,
    });
  }
  return active;
}
