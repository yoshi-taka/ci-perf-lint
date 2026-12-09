import { createHash } from "node:crypto";
import type { Diagnostic } from "./types.ts";

/** Stable identity for one finding across runs and output formats. */
export function findingFingerprint(finding: Diagnostic): string {
  return createHash("sha256")
    .update(
      [
        finding.ruleId,
        finding.location.path,
        finding.location.line,
        finding.location.column,
        finding.message,
      ].join("\0"),
    )
    .digest("hex");
}
