import type { RuleContext } from "../rule-engine.ts";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { getRunsOnLabelSpec } from "./shared/runs-on-facts.ts";
import { runsOnStickyCacheIssues } from "./shared/runs-on-decisions.ts";

const meta = {
  id: "runs-on-cache-configuration-mismatch",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/runs-on-cache-configuration-mismatch.md",
} satisfies RuleMeta;

const builtInRunner = /^\d+cpu-linux-(?:x64|arm64)$/;

function isRunsOnAction(step: WorkflowStep): boolean {
  return /^runs-on\/action@/i.test(step.uses ?? "");
}

function hasInput(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  return value !== undefined && value !== null;
}

export const runsOnCacheConfigurationMismatchRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      const spec = getRunsOnLabelSpec(job);
      // Pool jobs take the pool runner's configuration, and Fleet runners are
      // configured in Terraform, so the workflow label proves nothing there.
      if (!spec.isRunsOn || spec.fleet || spec.pool) {
        continue;
      }
      const actionSteps = job.steps.filter(isRunsOnAction);
      const stickySteps = actionSteps.filter((step) => hasInput(step.with?.sticky_cache));
      const issues = runsOnStickyCacheIssues({
        stickyCache: stickySteps.length > 0,
        // A runtime-dynamic label can supply sticky= at run time; do not claim it is missing.
        stickyDisk: spec.sticky || spec.runtimeDynamic,
        customRunner: Boolean(spec.runner && !builtInRunner.test(spec.runner)),
        container: Boolean(job.raw.container),
      });
      const problems = [
        issues.missingDisk ? "`sticky_cache` is requested without a `sticky=` label" : undefined,
        issues.container ? "`sticky_cache` is not supported in container jobs" : undefined,
      ].filter((problem): problem is string => problem !== undefined);
      if (problems.length === 0) {
        continue;
      }
      const evidence = stickySteps[0] ?? actionSteps[0];
      const node =
        evidence?.withNode ?? evidence?.usesNode ?? evidence?.node ?? job.idNode ?? job.node;
      findings.push(
        buildDiagnostic(workflow, meta, node, {
          message: `Job "${job.id}" has incomplete RunsOn cache configuration: ${problems.join("; ")}.`,
          why: "`sticky_cache` paths in `runs-on/action` need a sticky disk on the job, and the action does not support container jobs. Without a disk the action fails, and in a container it waits for a disk it cannot see.",
          suggestion:
            "Set a `sticky=` disk on the job for every `sticky_cache` path, or remove the paths, and keep sticky-disk steps out of container jobs.",
          measurementHint:
            "Check the `Complete runner` cache summary and the job log for RunsOn cache warnings, then compare cache hits and job duration after the change.",
          aiHandoff: `Review job "${job.id}" in ${workflow.relativePath}. Align the runs-on/action sticky_cache inputs with the job's sticky disk label or remove them, and keep sticky-disk steps out of container jobs. Keep unrelated steps, cache keys and runner shape unchanged.`,
          score: 45,
        }),
      );
    }
    return findings;
  },
};
