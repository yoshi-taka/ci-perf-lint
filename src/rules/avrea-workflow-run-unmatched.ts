import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { isAvreaCiWorkflow } from "./shared/avrea.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";

const meta = {
  id: "avrea-workflow-run-unmatched",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/avrea-workflow-run-unmatched.md",
} satisfies RuleMeta;

function onRecord(workflow: WorkflowDocument): Record<string, unknown> | undefined {
  const { on } = workflow;
  if (typeof on === "string") {
    return { [on]: null };
  }
  if (Array.isArray(on)) {
    return Object.fromEntries(
      on
        .filter((event): event is string => typeof event === "string")
        .map((event) => [event, null]),
    );
  }
  if (on && typeof on === "object") {
    return on as Record<string, unknown>;
  }
  return undefined;
}

function workflowRunNames(workflow: WorkflowDocument): string[] {
  const config = onRecord(workflow)?.workflow_run;
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return [];
  }
  const names = (config as Record<string, unknown>).workflows;
  return Array.isArray(names)
    ? names.filter((name): name is string => typeof name === "string" && name.trim().length > 0)
    : [];
}

function matchesTarget(candidate: WorkflowDocument, target: string): boolean {
  if (!isAvreaCiWorkflow(candidate)) {
    return false;
  }
  const normalized = candidate.relativePath.replace(/\\/g, "/");
  const wanted = target.replace(/\\/g, "/").replace(/^\.\//, "");
  return (
    candidate.name === target ||
    normalized === wanted ||
    normalized.endsWith(`/${wanted}`) ||
    normalized.split("/").pop() === wanted
  );
}

export const avreaWorkflowRunUnmatchedRule = {
  meta,
  check(workflow: WorkflowDocument, context: RuleContext) {
    if (!isAvreaCiWorkflow(workflow)) {
      return [];
    }
    const names = workflowRunNames(workflow);
    const candidates = context.allWorkflows ?? [];
    if (names.length === 0 || candidates.length === 0) {
      return [];
    }

    const unmatched = names.filter(
      (name) =>
        !name.includes("${{") && !candidates.some((candidate) => matchesTarget(candidate, name)),
    );
    if (unmatched.length === 0) {
      return [];
    }

    return [
      buildDiagnostic(workflow, meta, workflow.onNode ?? workflow.nameNode, {
        message: `workflow_run names ${unmatched.map((name) => `\`${name}\``).join(", ")}, but no matching Avrea CI workflow exists.`,
        why: "Only Avrea CI runs trigger an Avrea CI workflow_run workflow; GitHub Actions runs in `.github/workflows/` do not. A workflow that still waits for a GitHub Actions workflow never starts.",
        suggestion:
          "Copy the named workflow to `.avrea/workflows/` and match its `name` or path, or keep the whole workflow_run chain on GitHub Actions.",
        measurementHint:
          "Complete the named workflow and confirm the dependent Avrea CI workflow starts with the expected branch filter.",
        aiHandoff: `Review ${workflow.relativePath} and move the named upstream workflow to Avrea CI together with its dependent workflow_run workflow. Preserve event filters, secrets, and deployment safeguards.`,
        score: 86,
      }),
    ];
  },
};
