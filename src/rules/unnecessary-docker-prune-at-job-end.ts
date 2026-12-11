import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { jobRunsOnStandardHostedRunner, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "unnecessary-docker-prune-at-job-end",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/unnecessary-docker-prune-at-job-end.md",
} satisfies RuleMeta;

const pruneScopes = new Set(["builder", "container", "image", "system", "volume"]);

function runsDockerPrune(step: WorkflowStep): boolean {
  return shellInvocations(step.run ?? "", false).some((words) => {
    if (words[0] !== "docker") {
      return false;
    }
    const pruneIndex = words.indexOf("prune");
    return pruneIndex > 0 && pruneScopes.has(words[pruneIndex - 1]!);
  });
}

export const unnecessaryDockerPruneAtJobEndRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow || !jobRunsOnStandardHostedRunner(job)) {
        continue;
      }

      const lastStep = job.steps.findLast((step) => !stepIsStaticallyDisabled(step));
      if (!lastStep || !runsDockerPrune(lastStep)) {
        continue;
      }

      const label = lastStep.name ? `"${lastStep.name}"` : "the final step";
      findings.push(
        buildDiagnostic(workflow, meta, lastStep.runNode ?? lastStep.node, {
          message: `Job "${job.id}" ends with a Docker prune in ${label} on a GitHub-hosted runner.`,
          why: "GitHub-hosted runners are discarded after the job, so pruning images, containers or build cache at the end cannot help any later work. It only adds the prune's own runtime to the job.",
          suggestion:
            "Remove the final Docker prune step on ephemeral hosted runners, or keep it only for self-hosted or persistent runners where the disk is reused.",
          measurementHint:
            "Compare total job duration before and after removing the trailing prune; the build and test steps should be unchanged.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Remove the Docker prune that runs as the last effective step, unless this workflow targets self-hosted or persistent runners. Preserve earlier pre-build prunes that free disk.`,
          score: 38,
        }),
      );
    }

    return findings;
  },
};
