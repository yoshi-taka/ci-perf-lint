import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import {
  isAvreaCiWorkflow,
  isAvreaRunnerLabel,
  jobUsesRunnerGroup,
  runsOnLabelVariants,
} from "./shared/avrea.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";

const meta = {
  id: "avrea-non-avrea-runner-label",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/avrea-non-avrea-runner-label.md",
} satisfies RuleMeta;

function offendingLabels(job: WorkflowJob): string[] | undefined {
  const variants = runsOnLabelVariants(job);
  if (variants.length === 0) {
    return undefined;
  }
  const labels = [...new Set(variants.flat())];
  if (labels.some((label) => label.includes("${{"))) {
    return undefined;
  }
  if (variants.every((variant) => variant.some(isAvreaRunnerLabel))) {
    return undefined;
  }
  const offenders = labels.filter((label) => !isAvreaRunnerLabel(label));
  return offenders.length > 0 ? offenders : undefined;
}

export const avreaNonAvreaRunnerLabelRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    if (!isAvreaCiWorkflow(workflow)) {
      return [];
    }

    return workflow.jobs.flatMap((job) => {
      if (job.usesReusableWorkflow) {
        return [];
      }
      if (jobUsesRunnerGroup(job)) {
        return [
          buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
            message: `Job "${job.id}" uses a runner-group object, which Avrea CI does not support.`,
            why: "Avrea CI resolves every `runs-on` value to an Avrea Linux, macOS, or Windows runner label. GitHub runner groups have no Avrea equivalent, so the job fails before a VM starts.",
            suggestion:
              "Replace the runner-group object with an Avrea runner label that matches the job's operating system and size.",
            measurementHint:
              "Start an Avrea CI run and confirm the job is assigned to the intended runner instead of failing during workflow validation.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and replace only the runner-group object with a supported Avrea runner label. Preserve the job's OS, architecture, and capacity requirements.`,
            score: 88,
          }),
        ];
      }

      const labels = offendingLabels(job);
      if (!labels) {
        return [];
      }
      return [
        buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
          message: `Job "${job.id}" requests ${labels.map((label) => `\`${label}\``).join(", ")}, which is not an Avrea runner label.`,
          why: "Avrea CI requires every static `runs-on` label to resolve to an Avrea Linux, macOS, or Windows runner. GitHub-hosted and self-hosted labels do not execute on Avrea, and a job can fail before its first step.",
          suggestion:
            "Change `runs-on` to a supported Avrea runner label with the same operating system, architecture, and approximate size.",
          measurementHint:
            "Start an Avrea CI run and verify the job leaves the queue and starts on the intended runner.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and change only its runner label to an Avrea runner. Preserve the OS, architecture, container, and size requirements.`,
          score: 88,
        }),
      ];
    });
  },
};
