import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  isNamespaceArtifactMigrationJob,
  usesGithubDownload,
  usesGithubUpload,
} from "./shared/namespace-artifact-migration.ts";

const meta = {
  id: "namespace-artifact-actions",
  severity: "suggestion",
  confidence: "medium",
  docsPath: "docs/rules/namespace-artifact-actions.md",
} satisfies RuleMeta;

export const namespaceArtifactActionsRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (!isNamespaceArtifactMigrationJob(workflow, job)) {
        return [];
      }
      const offenders: WorkflowStep[] = job.steps.filter(
        (step) => usesGithubUpload(step) || usesGithubDownload(step),
      );
      if (offenders.length === 0) {
        return [];
      }
      const first = offenders[0]!;
      const steps = offenders
        .map((step, index) => step.name ?? step.uses ?? `step ${index + 1}`)
        .join(", ");
      return [
        buildDiagnostic(workflow, meta, first.usesNode ?? first.node, {
          message: `Job "${job.id}" uses GitHub artifact actions (${steps}) for an artifact that is uploaded and downloaded by Namespace jobs.`,
          why: "Namespace provides API-compatible artifact actions backed by its high-performance artifact storage. When both the producer and consumer are Namespace jobs, the same artifact names can use that storage instead of the GitHub artifact path.",
          suggestion:
            "Replace actions/upload-artifact with namespace-actions/upload-artifact@v1 and actions/download-artifact with namespace-actions/download-artifact@v2. Keep artifact names, paths, retention and downstream consumers unchanged.",
          measurementHint:
            "Compare artifact upload/download duration and job wall-clock time on a warm run. Confirm the artifact is still available to every consumer, publication and required checks are unchanged.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and replace only the GitHub artifact action references with their Namespace equivalents. Preserve artifact names, paths, retention, conditions and any step that publishes to GitHub. Do not change this when the artifact is consumed by a GitHub-hosted job or from the Actions UI.`,
          score: 40,
        }),
      ];
    });
  },
};
