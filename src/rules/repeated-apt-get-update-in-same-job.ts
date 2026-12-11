import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "repeated-apt-get-update-in-same-job",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/repeated-apt-get-update-in-same-job.md",
} satisfies RuleMeta;

const sourceChangePattern =
  /\/etc\/apt\/sources\.list|add-apt-repository|apt-add-repository|apt-key/;

function aptUpdateCount(step: WorkflowStep): number {
  return shellInvocations(step.run ?? "", false).filter((words) => {
    if (!["apt", "apt-get"].includes(words[0] ?? "")) {
      return false;
    }
    return words.slice(1).find((word) => !word.startsWith("-")) === "update";
  }).length;
}

export const repeatedAptGetUpdateInSameJobRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }

      const groups = new Map<string, { step: WorkflowStep; index: number; count: number }[]>();
      for (const [index, step] of job.steps.entries()) {
        if (stepIsStaticallyDisabled(step)) {
          continue;
        }
        const condition = (step.if ?? "").trim();
        if (/failure|cancelled|always/.test(condition)) {
          continue;
        }
        const count = aptUpdateCount(step);
        if (count === 0) {
          continue;
        }
        const group = groups.get(condition) ?? [];
        group.push({ step, index, count });
        groups.set(condition, group);
      }

      for (const updates of groups.values()) {
        const total = updates.reduce((sum, entry) => sum + entry.count, 0);
        if (total < 2) {
          continue;
        }

        const first = updates[0]!;
        const last = updates.at(-1)!;
        const changesSources = job.steps
          .slice(first.index + 1, last.index)
          .some((step) => sourceChangePattern.test(step.run ?? ""));
        if (changesSources) {
          continue;
        }

        const labels = updates.map(({ index }) => `#${index + 1}`).join(", ");
        findings.push(
          buildDiagnostic(workflow, meta, first.step.runNode ?? first.step.node, {
            message: `Job "${job.id}" runs apt-get update ${total} times across steps ${labels}.`,
            why: "apt-get update refreshes the system-wide package indexes. A later call in the same job re-fetches the same indexes unless the package sources changed in between.",
            suggestion:
              "Run apt-get update once before the packages are installed, or remove the later call unless an earlier step added or changed a package source.",
            measurementHint:
              "Compare the job's apt step duration and total job time before and after removing the redundant update.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Keep one apt-get update before the first install and remove the later ones, unless a step between them changes apt sources.`,
            score: 60,
          }),
        );
      }
    }

    return findings;
  },
};
