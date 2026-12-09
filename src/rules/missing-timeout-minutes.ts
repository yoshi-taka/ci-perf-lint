import type { RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import {
  hasDirectHeavySignals,
  isHeavyJob,
  jobIsStaticallyDisabled,
  jobHasTimeout,
  workflowLooksAgenticLike,
  workflowLooksReleaseLike,
} from "./shared/workflow-jobs.ts";
import {
  workflowHasManualOnlyTrigger,
  workflowHasPullRequestTrigger,
  workflowHasPushTrigger,
} from "./shared/workflow-triggers.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { getTriggerFacts } from "./shared/trigger-facts.ts";
import { getJobFacts } from "./shared/workflow-analysis.ts";
import { workflowCommandWorkText } from "./shared/workflow-step-text.ts";
import { identityDiagnosticTransform, pipe } from "./shared/diagnostic-transform.ts";
import {
  withRepositoryTimeoutPrecedent,
  withSimilarWorkflowTimeoutConsensus,
} from "./shared/similar-workflow-consensus.ts";

const meta = {
  id: "missing-timeout-minutes",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/missing-timeout-minutes.md",
} satisfies RuleMeta;

function stepLooksHeavy(step: WorkflowDocument["jobs"][number]["steps"][number]): boolean {
  const commands = workflowCommandWorkText(step.run ?? "");
  const name = commands || step.uses ? (step.name ?? "") : "";
  const text = `${name} ${step.uses ?? ""} ${commands}`.toLowerCase();
  return /(build|publish|release|deploy|upload|npm|pnpm|yarn|bun|cargo|gradle|maven|pytest|jest|vitest|tauri|electron)/.test(
    text,
  );
}

function jobHasHeavyStepTimeout(job: WorkflowDocument["jobs"][number]): boolean {
  return job.steps.some((step) => step.timeoutNode && stepLooksHeavy(step));
}

/**
 * Release-like for timeout purposes only. Deploy/publish jobs are treated as
 * release-like here, but the shared release-like classification in
 * workflow-analysis intentionally does not include them: widening it would
 * also exempt deploy jobs from deep/sparse checkout advice and CDK deploy
 * rules that key off the shared classification.
 */
function jobLooksReleaseLikeForTimeout(
  workflow: WorkflowDocument,
  job: WorkflowDocument["jobs"][number],
): boolean {
  return (
    workflowLooksReleaseLike(workflow, job) ||
    /\bdeploy\b|\bpublish\b/.test(job.id.toLowerCase()) ||
    /\bdeploy\b|\bpublish\b/.test(workflow.name?.toLowerCase() ?? "")
  );
}

export const missingTimeoutMinutesRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    if (workflowHasManualOnlyTrigger(workflow)) {
      return [];
    }

    const hasStandardTrigger =
      workflowHasPullRequestTrigger(workflow) || workflowHasPushTrigger(workflow);
    const { events } = getTriggerFacts(workflow);
    const hasCommentOrReviewTrigger =
      events.has("issue_comment") ||
      events.has("pull_request_review_comment") ||
      events.has("pull_request_review");

    if (!hasStandardTrigger && !hasCommentOrReviewTrigger) {
      return [];
    }

    return workflow.jobs
      .filter(
        (job) =>
          !job.usesReusableWorkflow &&
          !jobIsStaticallyDisabled(job) &&
          (hasStandardTrigger || getJobFacts(job).looksAgenticLike) &&
          ((isHeavyJob(job) &&
            (hasDirectHeavySignals(job) || jobLooksReleaseLikeForTimeout(workflow, job))) ||
            workflowLooksAgenticLike(workflow, job)) &&
          !jobHasTimeout(job),
      )
      .map((job) =>
        pipe(
          identityDiagnosticTransform,
          withRepositoryTimeoutPrecedent(_context, workflow.relativePath, job.id),
          withSimilarWorkflowTimeoutConsensus(_context, workflow.relativePath, job.id, {
            scoreBonus: 6,
            why: "That makes this look less like a consciously unbounded job and more like one timeout policy gap in an otherwise consistent repository.",
            aiHandoff:
              "Use similar jobs in this repository as the starting point for the timeout value before tuning for this job's actual wall-clock behavior.",
          }),
        )(
          buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
            message: `Job "${job.id}" does not define job-level timeout-minutes.`,
            why: jobHasHeavyStepTimeout(job)
              ? "This job already times out at least one heavy step, but without a job-level timeout the rest of the job still falls back to the platform default timeout."
              : workflowLooksAgenticLike(workflow, job)
                ? "Without a job-level timeout, a hung agentic or AI-assisted job falls back to the platform default timeout and can keep consuming runner capacity for much longer than intended."
                : jobLooksReleaseLikeForTimeout(workflow, job)
                  ? "Without a job-level timeout, a hung release-like job falls back to the platform default timeout and can keep holding runner capacity and deployment-critical locks much longer than intended."
                  : "Without a job-level timeout, a hung or degraded job falls back to the platform default timeout and can keep consuming runner capacity much longer than intended.",
            suggestion:
              "Set a job-level timeout-minutes that matches the expected duration and failure budget for this job.",
            measurementHint:
              "Force or simulate a hung run and confirm the job is terminated at the configured timeout.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and add a sensible timeout-minutes value without breaking legitimate long-running work.`,
            score:
              (jobLooksReleaseLikeForTimeout(workflow, job) ||
                workflowLooksAgenticLike(workflow, job)) &&
              !jobHasHeavyStepTimeout(job)
                ? 34
                : 28,
          }),
        ),
      );
  },
};
