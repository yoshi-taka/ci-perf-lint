import type { Diagnostic } from "./types.ts";

function escapeData(value: string): string {
  return value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

function escapeProperty(value: string): string {
  return escapeData(value).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

function command(level: "error" | "warning" | "notice", finding: Diagnostic): string {
  const properties = [
    `file=${escapeProperty(finding.location.path)}`,
    `line=${finding.location.line}`,
    `col=${finding.location.column}`,
    `title=${escapeProperty(finding.ruleId)}`,
  ].join(",");
  return `::${level} ${properties}::${escapeData(finding.message)}`;
}

/** GitHub Actions workflow commands, one annotation per finding. */
export function renderGithubAnnotations(findings: readonly Diagnostic[]): string {
  return findings
    .map((finding) =>
      command(
        finding.severity === "error"
          ? "error"
          : finding.severity === "warning"
            ? "warning"
            : "notice",
        finding,
      ),
    )
    .join("\n");
}
