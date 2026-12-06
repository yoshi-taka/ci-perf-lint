import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { isAvreaCiWorkflow } from "./shared/avrea.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";

const meta = {
  id: "avrea-unsupported-trigger",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/avrea-unsupported-trigger.md",
} satisfies RuleMeta;

const supportedTriggers = new Set([
  "push",
  "pull_request",
  "workflow_dispatch",
  "workflow_run",
  "workflow_call",
]);

function eventNames(on: unknown): string[] {
  if (typeof on === "string") {
    return [on];
  }
  if (Array.isArray(on)) {
    return on.filter((event): event is string => typeof event === "string");
  }
  if (on && typeof on === "object") {
    return Object.keys(on);
  }
  return [];
}

export const avreaUnsupportedTriggerRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    if (!isAvreaCiWorkflow(workflow)) {
      return [];
    }
    const unsupported = eventNames(workflow.on)
      .filter((event) => !supportedTriggers.has(event))
      .sort();
    if (unsupported.length === 0) {
      return [];
    }

    return [
      buildDiagnostic(workflow, meta, workflow.onNode ?? workflow.nameNode, {
        message: `Avrea CI does not run the ${unsupported.map((event) => `\`${event}\``).join(", ")} trigger here.`,
        why: "Avrea CI schedules only push, pull request, manual, reusable-workflow, and its own workflow_run events. GitHub Actions events such as schedule, repository_dispatch, pull_request_target, and merge_group do not create Avrea CI runs, so the workflow can appear configured while never running.",
        suggestion:
          "Keep unsupported-event workflows on GitHub Actions, or move the work to a trigger Avrea CI supports and verify a run appears in the Avrea console.",
        measurementHint:
          "Trigger the event and confirm a matching Avrea CI run is created; a missing run means the trigger is still unsupported.",
        aiHandoff: `Review ${workflow.relativePath} and move only the unsupported trigger's work to a supported Avrea CI event or back to GitHub Actions. Preserve deployment, credentials, and required checks.`,
        score: 90,
      }),
    ];
  },
};
