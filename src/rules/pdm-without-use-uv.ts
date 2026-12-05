import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { collectPdmWorkflowCandidates } from "./shared/pdm-workflow-context.ts";

const meta = {
  id: "pdm-without-use-uv",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/pdm-without-use-uv.md",
} satisfies RuleMeta;

export const pdmWithoutUseUvRule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext) {
    if (!context.scanContext) {
      return [];
    }
    const findings: Diagnostic[] = [];
    for (const { job, step, directory, explicitlyDisabled } of await collectPdmWorkflowCandidates(
      workflow,
      context.scanContext,
    )) {
      findings.push(
        buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
          message: `Job "${job.id}" runs PDM in project "${directory}" ${explicitlyDisabled ? "with PDM_USE_UV explicitly disabling uv" : "without an enabled local uv backend"}.`,
          why: "PDM can use uv for dependency resolution and installation through its use_uv configuration, speeding up lock operations and package installation.",
          suggestion:
            "Review the effective PDM backend. If compatible, install uv and enable it in the owning project's pdm.toml or CI environment; preserve intentional disables.",
          measurementHint: "Compare pdm lock and install times before and after enabling use_uv.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}", project "${directory}" and its effective PDM_USE_UV environment before changing the backend. Preserve intentional disables and compatibility tests. Check PDM >=2.19, uv availability, PEP 582 layout, editable VCS requirements, source filters, resolution exclusions and lock/update strategies. If compatible, run "pdm config --local use_uv true" from the owning project or adjust the actual overriding environment; do not edit root/sibling config or remove an intentional environment override just to clear this warning. Compare equivalent lock/install/test results; local configuration alone does not prove CI waste.`,
          score: 46,
        }),
      );
    }
    return findings;
  },
};
