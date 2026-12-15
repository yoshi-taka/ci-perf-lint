import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { getRunsOnLabelSpec } from "./shared/runs-on-facts.ts";
import { shouldFlagRunsOnLabel } from "./shared/runs-on-decisions.ts";

const meta = {
  id: "runs-on-invalid-label",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/runs-on-invalid-label.md",
} satisfies RuleMeta;

function quoted(keys: readonly string[]): string {
  return keys.map((key) => `"${key}"`).join(", ");
}

export const runsOnInvalidLabelRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      const spec = getRunsOnLabelSpec(job);
      if (!spec.isRunsOn) {
        continue;
      }
      if (
        !shouldFlagRunsOnLabel({
          unknownLabels: spec.unknownKeys.length > 0,
          repeatedLabels: spec.repeatedKeys.length > 0,
          poolAndFleet: spec.pool && spec.fleet,
        })
      ) {
        continue;
      }
      const issues: string[] = [];
      if (spec.unknownKeys.length > 0) {
        issues.push(`unknown ${quoted(spec.unknownKeys)}`);
      }
      if (spec.repeatedKeys.length > 0) {
        issues.push(`repeated ${quoted(spec.repeatedKeys)}`);
      }
      if (spec.pool && spec.fleet) {
        issues.push('"pool" combined with "fleet"');
      }
      findings.push(
        buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
          message: `Job "${job.id}" uses RunsOn labels that the stack refuses: ${issues.join("; ")}.`,
          why: "Since RunsOn v3.8, a job whose labels are unknown, repeated, or combine `pool` with `fleet` gets no runner: it stays queued until the label is fixed.",
          suggestion:
            "Use only documented RunsOn labels, each once, and target either a pool or a fleet. To make a label unique, suffix the run ID instead of adding a custom label.",
          measurementHint:
            "Re-run the job and confirm that a runner is assigned, and that the RunsOn application log no longer reports `Rejecting job with disallowed or mismatched RunsOn labels`.",
          aiHandoff: `Fix the runs-on label of job "${job.id}" in ${workflow.relativePath}: remove or replace unknown tokens, de-duplicate repeated keys, and keep either pool= or fleet=. Preserve the runner shape, run ID and steps.`,
          score: 60,
        }),
      );
    }
    return findings;
  },
};
