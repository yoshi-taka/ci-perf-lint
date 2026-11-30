import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { getRunsOnSpec } from "./shared/runs-on-facts.ts";
import { jobRunsOnNamespaceRunner } from "./shared/namespace-runs-on.ts";

const meta = {
  id: "namespace-artifact-actions",
  severity: "suggestion",
  confidence: "medium",
  docsPath: "docs/rules/namespace-artifact-actions.md",
} satisfies RuleMeta;

function usesGithubArtifactAction(step: WorkflowStep): boolean {
  return (
    /^actions\/upload-artifact@/i.test(step.uses ?? "") ||
    /^actions\/download-artifact@/i.test(step.uses ?? "")
  );
}

function usesNamespaceArtifactAction(step: WorkflowStep): boolean {
  return /^namespace-actions\/(?:upload|download)-artifact@/i.test(step.uses ?? "");
}

function publishesToGithub(job: WorkflowJob): boolean {
  return job.steps.some(usesReleasePublishing);
}

function usesReleasePublishing(step: WorkflowStep): boolean {
  return (
    /^(?:softprops\/action-gh-release|ncipollo\/release-action|actions\/upload-release-asset)@/i.test(
      step.uses ?? "",
    ) || /\bgh release (?:upload|create|edit)\b/i.test(step.run ?? "")
  );
}

/** Artifacts published on GitHub must stay in GitHub's artifact store. */
function workflowPublishesToGithub(workflow: WorkflowDocument): boolean {
  return workflow.jobs.some((job) => job.steps.some(usesReleasePublishing));
}

function usesCrossRunDownload(step: WorkflowStep): boolean {
  return (
    /^actions\/download-artifact@/i.test(step.uses ?? "") &&
    ["github-token", "repository", "run-id", "run-name"].some(
      (key) => step.with?.[key] !== undefined,
    )
  );
}

/** A mixed workflow may move an artifact between Namespace and GitHub-hosted jobs. */
function hasStandardHostedJob(workflow: WorkflowDocument): boolean {
  return workflow.jobs.some((job) => getRunsOnSpec(job).isStandardHosted);
}

export const namespaceArtifactActionsRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    if (hasStandardHostedJob(workflow) || workflowPublishesToGithub(workflow)) {
      return [];
    }
    return workflow.jobs.flatMap((job) => {
      if (
        job.usesReusableWorkflow ||
        !jobRunsOnNamespaceRunner(job) ||
        getRunsOnSpec(job).usesContainer ||
        publishesToGithub(job)
      ) {
        return [];
      }
      const offenders = job.steps.filter(
        (step) => usesGithubArtifactAction(step) && !usesCrossRunDownload(step),
      );
      if (offenders.length === 0 || job.steps.some(usesNamespaceArtifactAction)) {
        return [];
      }
      const first = offenders[0]!;
      const steps = offenders
        .map((step, index) => step.name ?? step.uses ?? `step ${index + 1}`)
        .join(", ");
      return [
        buildDiagnostic(workflow, meta, first.usesNode ?? first.node, {
          message: `Job "${job.id}" uses GitHub artifact actions (${steps}) on a Namespace runner.`,
          why: "Namespace provides API-compatible artifact actions backed by its high-performance artifact storage. On Namespace runners they avoid the GitHub artifact upload/download path while keeping the same inputs. A GitHub-hosted job or a GitHub release consumer cannot read those artifacts, so mixed workflows are left alone.",
          suggestion:
            "Replace actions/upload-artifact with namespace-actions/upload-artifact@v1 and actions/download-artifact with namespace-actions/download-artifact@v2. Keep artifact names, paths, retention and downstream consumers unchanged.",
          measurementHint:
            "Compare artifact upload/download duration and job wall-clock time on a warm run. Confirm the artifact is still available to every consumer, publication and required checks are unchanged.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and replace only the GitHub artifact action references with their Namespace equivalents. Preserve artifact names, paths, retention, conditions and any step that publishes to GitHub. Do not change this when the artifact is consumed by a GitHub-hosted job.`,
          score: 42,
        }),
      ];
    });
  },
};
