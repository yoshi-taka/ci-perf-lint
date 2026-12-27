import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { getRunsOnLabelSpec } from "./shared/runs-on-facts.ts";
import { shouldFlagRunsOnMatrixLabel } from "./shared/runs-on-decisions.ts";
import {
  expandMatrixCombinations,
  matrixExpansionIsUnresolved,
} from "./shared/matrix-expansion.ts";
import { jobHasMatrix } from "./shared/workflow-jobs.ts";

const meta = {
  id: "runs-on-label-not-unique",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/runs-on-label-not-unique.md",
} satisfies RuleMeta;

/** A matrix with a single combination cannot overlap with itself. */
function matrixCanRunEntriesConcurrently(job: WorkflowJob): boolean {
  const strategy = job.raw.strategy;
  if (!strategy || typeof strategy !== "object" || Array.isArray(strategy)) {
    return true;
  }
  const record = strategy as Record<string, unknown>;
  const maxParallel = record["max-parallel"];
  if (maxParallel === 1 || maxParallel === "1") {
    return false;
  }
  const matrix = record.matrix;
  if (!matrix || typeof matrix !== "object" || Array.isArray(matrix)) {
    // Dynamic or unknown matrices cannot be proven to have one combination.
    return true;
  }
  if (matrixExpansionIsUnresolved(matrix)) {
    return true;
  }
  const combinations = expandMatrixCombinations(matrix);
  return combinations === undefined ? true : combinations.length > 1;
}

export const runsOnLabelNotUniqueRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      const spec = getRunsOnLabelSpec(job);
      if (!spec.isRunsOn || spec.fleet) {
        continue;
      }
      const node = job.idNode ?? job.node;
      if (
        shouldFlagRunsOnMatrixLabel({
          matrix: jobHasMatrix(job),
          multipleEntries: matrixCanRunEntriesConcurrently(job),
          hasMatrixReference: spec.hasMatrixReference,
        })
      ) {
        findings.push(
          buildDiagnostic(workflow, meta, node, {
            message: `Job "${job.id}" runs a matrix but every matrix entry requests the same RunsOn label.`,
            why: "GitHub matches runners by label. When all matrix entries ask for the same label, a runner launched for one entry can be handed to another entry, and the first one waits for a replacement launch.",
            suggestion:
              "Add a value unique to each matrix entry to the run ID, such as a matrix value or strategy.job-index, so every entry requests a different label.",
            measurementHint:
              "Compare queue time and the number of replacement runner launches for the matrix before and after making the label unique.",
            aiHandoff: `Update the runs-on label of job "${job.id}" in ${workflow.relativePath} so every matrix entry gets a unique label, for example runs-on=\${{ github.run_id }}-\${{ matrix.<shard> }}. Keep the runner shape, matrix axes and steps unchanged.`,
            score: 55,
          }),
        );
      }
    }
    return findings;
  },
};
