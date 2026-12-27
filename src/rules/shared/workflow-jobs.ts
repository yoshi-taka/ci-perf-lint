import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../../workflow.ts";
import type { YAMLMap } from "../../yaml/index.ts";
import { getScalarValue, getMapValue, getNode } from "../../workflow.ts";
import { getJobFacts, getWorkflowFacts } from "./workflow-analysis.ts";
import { stepConditionIsStaticallyDisabled } from "./step-disabled-decision.ts";
import { jobIsKnownLightweightCheckOnly } from "./lightweight-checks.ts";
import { jobRunsOnStandardHostedMacos } from "./runs-on-facts.ts";

export { jobRunsOnStandardHostedMacos };

export function isHeavyWorkflow(workflow: WorkflowDocument): boolean {
  return getWorkflowFacts(workflow).isHeavyWorkflow;
}

export function isHeavyJob(job: WorkflowJob): boolean {
  return getJobFacts(job).isHeavyJob;
}

export function hasDirectHeavySignals(job: WorkflowJob): boolean {
  return getJobFacts(job).hasDirectHeavySignals;
}

export function workflowHasConcurrency(workflow: WorkflowDocument): boolean {
  return getWorkflowFacts(workflow).hasConcurrency;
}

export function workflowJobCount(workflow: WorkflowDocument): number {
  return workflow.jobs.length;
}

export function jobHasMatrix(job: WorkflowJob): boolean {
  if (!isYamlMap(job.node)) {
    const strategy = job.raw.strategy;
    if (!strategy || typeof strategy !== "object" || Array.isArray(strategy)) {
      return false;
    }
    const matrix = (strategy as Record<string, unknown>).matrix;
    return Boolean(matrix) && typeof matrix === "object";
  }
  const strategy = getMapValue(job.node, "strategy");
  if (!strategy) {
    return false;
  }
  const matrix = strategy.matrix;
  return Boolean(matrix) && typeof matrix === "object";
}

export function jobHasTimeout(job: WorkflowJob): boolean {
  if (!isYamlMap(job.node)) {
    const timeout = job.raw["timeout-minutes"];
    return (
      typeof timeout === "number" || (typeof timeout === "string" && timeout.trim().length > 0)
    );
  }
  const timeout = getScalarValue(job.node, "timeout-minutes");
  return typeof timeout === "number" || (typeof timeout === "string" && timeout.trim().length > 0);
}

export function jobIsStaticallyDisabled(job: WorkflowJob): boolean {
  if (!isYamlMap(job.node)) {
    const ifValue = job.raw.if;
    return ifValue === false || (typeof ifValue === "string" && ifValue.trim() === "false");
  }
  const ifValue = getScalarValue(job.node, "if");
  return ifValue === false || (typeof ifValue === "string" && ifValue.trim() === "false");
}

export function stepIsStaticallyDisabled(step: WorkflowStep): boolean {
  return stepConditionIsStaticallyDisabled({
    scalarIfFalse: getScalarValue(step.node, "if") === false,
    condition: step.if,
  });
}

function isYamlMap(node: unknown): node is YAMLMap<unknown, unknown> {
  return Boolean(node && typeof node === "object" && "items" in (node as Record<string, unknown>));
}

export function jobRunsOnHostedUbuntu(job: WorkflowJob): boolean {
  return getJobFacts(job).runsOnSpec.isUbuntu;
}

export function jobRunsOnHostedWindows(job: WorkflowJob): boolean {
  return getJobFacts(job).runsOnSpec.isWindows;
}

export function jobRunsOnHostedMacos(job: WorkflowJob): boolean {
  return getJobFacts(job).runsOnSpec.isMacos;
}

export function jobRunsOnStandardHostedRunner(job: WorkflowJob): boolean {
  return getJobFacts(job).runsOnSpec.isStandardHosted;
}

export function jobUsesContainer(job: WorkflowJob): boolean {
  return getJobFacts(job).runsOnSpec.usesContainer;
}

export function hasHistoryDependentCommand(job: WorkflowJob): boolean {
  return getJobFacts(job).hasHistoryDependentCommand;
}

/**
 * A step env var that names a diff base — `github.base_ref`, the PR base SHA,
 * or a conventional BASE_REF/BASE_SHA/MERGE_BASE/GUARD_DIFF_BASE binding —
 * says the job computes changes against history (agent-native's
 * mutation-shards passes `GITHUB_BASE_REF: ${{ github.base_ref }}` into a
 * script that runs `git merge-base` and `git diff`). Script indirection can
 * hide the git calls, so the env binding is the visible evidence.
 */
export function jobBindsDiffBaseVariable(job: WorkflowJob): boolean {
  const diffBasePattern =
    /github\.base_ref|github\.event\.pull_request\.base\.sha|github\.event\.merge_group\.base_sha|\b(?:GITHUB_BASE_REF|GUARD_DIFF_BASE|BASE_SHA|BASE_REF|MERGE_BASE|DIFF_BASE|BASE_BRANCH)\b/;
  return job.steps.some((step) => {
    const env = getNode(step.node, "env")?.toJSON();
    if (!env || typeof env !== "object") {
      return false;
    }
    const values = Object.values(env as Record<string, unknown>);
    return values.some((value) => typeof value === "string" && diffBasePattern.test(value));
  });
}

export function hasOpaqueRepoScriptExecution(job: WorkflowJob): boolean {
  return getJobFacts(job).hasOpaqueRepoScriptExecution;
}

export function jobPublishesScorecardResults(job: WorkflowJob): boolean {
  return job.steps.some((step) => {
    const uses = step.uses?.toLowerCase() ?? "";
    if (!uses.startsWith("ossf/scorecard-action@")) {
      return false;
    }
    return step.with?.publish_results === true || step.with?.publish_results === "true";
  });
}

export function workflowLooksReleaseLike(workflow: WorkflowDocument, job: WorkflowJob): boolean {
  return getJobFacts(job).looksReleaseLike;
}

/**
 * A job whose superseded runs are safe to cancel: a known lightweight check,
 * an agentic check, or a heavy job with direct build/test evidence that is
 * not release/mutation like. Unknown or mixed jobs are not safe validation.
 */
export function jobIsSafeValidationJob(workflow: WorkflowDocument, job: WorkflowJob): boolean {
  if (jobIsKnownLightweightCheckOnly(job, workflow)) {
    return true;
  }
  const facts = getJobFacts(job);
  if (facts.looksReleaseLike) {
    return false;
  }
  return (
    facts.looksAgenticLike ||
    workflowLooksAgenticLike(workflow, job) ||
    (facts.isHeavyJob && facts.hasDirectHeavySignals)
  );
}

export function workflowLooksMetaCheckLike(workflow: WorkflowDocument): boolean {
  return getWorkflowFacts(workflow).looksMetaCheckLike;
}

export function workflowLooksAgenticLike(workflow: WorkflowDocument, job?: WorkflowJob): boolean {
  return job
    ? getJobFacts(job).looksAgenticLike || getWorkflowFacts(workflow).looksAgenticLike
    : getWorkflowFacts(workflow).looksAgenticLike;
}

function jobOutputs(job: WorkflowJob): Record<string, unknown> | undefined {
  const outputs = getNode(job.node, "outputs")?.toJSON();
  if (outputs && typeof outputs === "object" && !Array.isArray(outputs)) {
    return outputs as Record<string, unknown>;
  }
  // A reusable-workflow call site re-exports the called workflow's outputs
  // through `needs.<job>.outputs.*` (handsontable's test.yml orchestrating
  // checks.yml is a real example), so a call job acts as a producer.
  return job.usesReusableWorkflow ? { reusable: true } : undefined;
}

function jobConditionText(job: WorkflowJob): string {
  // Gate surfaces only: `if` expressions (job and step) and the `with`
  // inputs of a reusable-workflow call (they gate the called pipeline's
  // jobs). Plain action `with` values and step `env` assignments are data
  // plumbing — managarm feeds `needs.cache-generic.outputs.caching-key`
  // into an actions/cache key, and grafana's release pipeline passes
  // `needs.setup.outputs.version` to builders as `VERSION`/`bucket-path`;
  // neither is change selection.
  const gateText = [
    typeof job.raw.if === "string" ? job.raw.if : "",
    job.usesReusableWorkflow ? JSON.stringify(job.raw.with ?? {}) : "",
    ...job.steps.map((step) => step.if ?? ""),
  ];
  return gateText.join(" ");
}

/**
 * A producer-reference expression acts as change selection when it makes a
 * decision — the template contains a comparison or boolean operator
 * (`==`, `!=`, `&&`, `contains(`, ...). A bare reference
 * `${{ needs.setup.outputs.version }}` only forwards data: grafana passes
 * the release version into builder `with` inputs that way, and managarm
 * feeds cache keys; neither gates execution.
 */
function referencesProducerAsGate(text: string, producerId: string): boolean {
  const pattern = new RegExp(`needs\\.${escapeRegex(producerId)}\\.outputs\\.`);
  const gateOperators = /[=!<>]|&&|\|\||\bcontains\(|\bstartsWith\(|\bendsWith\(/;
  const exprPattern = /\$\{\{[^}]*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = exprPattern.exec(text)) !== null) {
    const expr = match[0];
    if (pattern.test(expr) && gateOperators.test(expr)) {
      return true;
    }
  }
  // Unquoted `if:` conditions: the whole condition text is one expression.
  return pattern.test(text) && gateOperators.test(text);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Producer jobs whose `outputs` gate other jobs through
 * `needs.<producer>.outputs.*` conditions — a planner, dorny-paths-filter,
 * or determinator lane. A producer qualifies when at least three jobs and
 * two-fifths of the workflow consume its outputs, the same calibration the
 * trigger-filter rule uses to abstain (iyi's ci_plan, warp's params, rue's
 * affected-targets are real examples).
 */
export function workflowChangeSelectionProducerIds(
  workflow: WorkflowDocument,
): ReadonlySet<string> {
  const qualifying = new Set<string>();
  const jobs = workflow.jobs;
  for (const producer of jobs) {
    if (Object.keys(jobOutputs(producer) ?? {}).length === 0) {
      continue;
    }
    let consumers = 0;
    for (const job of jobs) {
      if (job.id !== producer.id && referencesProducerAsGate(jobConditionText(job), producer.id)) {
        consumers++;
      }
    }
    if (consumers >= 3 && consumers * 5 >= jobs.length * 2) {
      qualifying.add(producer.id);
    }
  }
  return qualifying;
}
