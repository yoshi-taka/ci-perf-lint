import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { namespaceRunnerShape } from "./shared/namespace-runner-shape.ts";

const meta = {
  id: "namespace-unbalanced-runner-shape",
  severity: "suggestion",
  confidence: "high",
  docsPath: "docs/rules/namespace-unbalanced-runner-shape.md",
} satisfies RuleMeta;

export const namespaceUnbalancedRunnerShapeRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (job.usesReusableWorkflow) {
        return [];
      }
      const shape = namespaceRunnerShape(job);
      if (!shape) {
        return [];
      }
      const missing =
        shape.shortfall === "vcpu"
          ? `only ${shape.vcpu} vCPU instead of ${shape.units}`
          : `only ${shape.memoryGb} GB of memory instead of ${shape.units * 2} GB`;
      const missingResource = shape.shortfall === "vcpu" ? "vCPU" : "memory";
      return [
        buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
          message: `Job "${job.id}" uses a ${shape.vcpu}x${shape.memoryGb} Namespace runner that is billed as ${shape.recommended} compute units without receiving its ${missingResource}.`,
          why: `Linux and Windows Namespace shapes are billed in units of max(vCPU, RAM/2). A ${shape.vcpu}x${shape.memoryGb} shape consumes ${shape.units} units, the same as the standard ${shape.recommended} shape, but provides ${missing}. The current rate already includes the extra compute.`,
          suggestion: `Use the standard ${shape.recommended} shape for this job to get the vCPU already covered by the current rate. Keep the operating system, architecture, profile features and all other runner labels unchanged.`,
          measurementHint:
            "Compare job wall-clock time and unit minutes at the same concurrency setting before and after the change. Confirm the job still starts promptly and that platform limits and required checks are unchanged.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and change only the machine shape label from ${shape.vcpu}x${shape.memoryGb} to ${shape.recommended}. Preserve the OS, architecture, suffix features, companion labels, cache settings and any workload-specific shape requirement.`,
          score: 46,
        }),
      ];
    });
  },
};
