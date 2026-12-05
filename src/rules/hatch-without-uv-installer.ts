import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { collectHatchWorkflowCandidates } from "./shared/hatch-workflow-context.ts";

const meta = {
  id: "hatch-without-uv-installer",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/hatch-without-uv-installer.md",
} satisfies RuleMeta;

export const hatchWithoutUvInstallerRule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext) {
    if (!context.scanContext) {
      return [];
    }

    const findings: Diagnostic[] = [];
    for (const { job, step, directory, selected } of await collectHatchWorkflowCandidates(
      workflow,
      context.scanContext,
    )) {
      const tableName = selected.includes(".") ? JSON.stringify(selected) : selected;
      findings.push(
        buildDiagnostic(workflow, meta, step.runNode ?? step.node, {
          message: `Job "${job.id}" runs Hatch environment "${selected}" in project "${directory}" without an enabled uv installer.`,
          why: "Hatch virtual environments can use uv for dependency installation and environment creation. Savings depend on the selected environment and dependencies; build metadata alone does not establish slow CI work.",
          suggestion: `If compatible, set installer = "uv" in [tool.hatch.envs.${tableName}] in the owning project's pyproject.toml (or [envs.${tableName}] in hatch.toml). Check templates and runtime overrides; preserve intentional pip environments.`,
          measurementHint:
            "Compare hatch environment creation time before and after adding the uv installer setting.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}", project "${directory}", environment "${selected}". Check the effective installer, inheritance, detached environments and HATCH_ENV_TYPE_VIRTUAL_UV_PATH before changing configuration. If compatible, use [tool.hatch.envs.${tableName}] in pyproject.toml or [envs.${tableName}] in hatch.toml. Preserve intentional pip environments; do not edit root/sibling projects to clear this warning. Compare equivalent environment creation and tests; local configuration alone does not prove CI waste.`,
          score: 46,
        }),
      );
    }
    return findings;
  },
};
