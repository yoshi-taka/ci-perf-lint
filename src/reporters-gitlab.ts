import { findingFingerprint } from "./reporters-fingerprint.ts";
import type { Diagnostic, Severity } from "./types.ts";

type GitlabSeverity = "critical" | "major" | "minor";

function gitlabSeverity(severity: Severity): GitlabSeverity {
  switch (severity) {
    case "error":
      return "critical";
    case "warning":
      return "major";
    case "suggestion":
      return "minor";
  }
}

interface GitlabCodeQualityEntry {
  description: string;
  check_name: string;
  fingerprint: string;
  severity: GitlabSeverity;
  location: {
    path: string;
    lines: { begin: number };
  };
}

/** GitLab Code Quality JSON for the merge-request widget. */
export function renderGitlabCodeQuality(findings: readonly Diagnostic[]): string {
  const entries: GitlabCodeQualityEntry[] = findings.map((finding) => ({
    description: finding.message,
    check_name: finding.ruleId,
    fingerprint: findingFingerprint(finding),
    severity: gitlabSeverity(finding.severity),
    location: {
      path: finding.location.path,
      lines: { begin: finding.location.line },
    },
  }));
  return JSON.stringify(entries, null, 2);
}
