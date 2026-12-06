import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { isAvreaCiWorkflow } from "./shared/avrea.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";

const meta = {
  id: "avrea-run-id-as-github-id",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/avrea-run-id-as-github-id.md",
} satisfies RuleMeta;

const runIdAsGithubId = [
  /\/actions\/runs\/[^\n]*?\$\{\{\s*github\.run_id\s*\}\}/i,
  /\bgh\s+run\s+(?:view|watch|download|rerun|cancel)\s+\$\{\{\s*github\.run_id\s*\}\}/i,
  /\/actions\/runs\/(?:\$\{GITHUB_RUN_ID\}|\$GITHUB_RUN_ID)\b/i,
];

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectStrings(entry, out);
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const entry of Object.values(value as Record<string, unknown>)) {
      collectStrings(entry, out);
    }
  }
}

function workflowStrings(workflow: WorkflowDocument): string[] {
  const out: string[] = [];
  collectStrings(
    workflow.parsed ?? { on: workflow.on, jobs: workflow.jobs.map((job) => job.raw) },
    out,
  );
  return out;
}

export const avreaRunIdAsGithubIdRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    if (!isAvreaCiWorkflow(workflow)) {
      return [];
    }
    const offending = workflowStrings(workflow).some((text) =>
      runIdAsGithubId.some((pattern) => pattern.test(text)),
    );
    if (!offending) {
      return [];
    }

    return [
      buildDiagnostic(workflow, meta, workflow.nameNode, {
        message:
          "The workflow builds a GitHub Actions run URL or GitHub CLI command with `github.run_id`.",
        why: "Avrea CI has its own run IDs. `github.run_id` is not a numeric GitHub Actions run ID, so links, API calls, and `gh run` commands that expect GitHub's ID fail or point at the wrong run.",
        suggestion:
          "Use the Avrea run URL or console for Avrea CI runs, or obtain the GitHub run identity from the GitHub event/API instead of assuming `github.run_id` is a GitHub Actions ID.",
        measurementHint:
          "Run the workflow and confirm the produced link or CLI command resolves to the intended run in the correct system.",
        aiHandoff: `Review ${workflow.relativePath} and remove assumptions that \`github.run_id\` is a GitHub Actions run ID. Preserve run identification needed for artifacts and logs, and use the Avrea run identifier where the code talks to Avrea.`,
        score: 86,
      }),
    ];
  },
};
