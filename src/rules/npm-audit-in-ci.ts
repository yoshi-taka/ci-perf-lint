import type { RuleMeta, Diagnostic } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { AnyWorkflowDocument } from "../ci-types.ts";
import {
  workflowHasPushTrigger,
  workflowHasPullRequestTrigger,
} from "./shared/workflow-triggers.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { collectCommandEntries } from "./shared/any-step.ts";
import { shouldFlagNpmAudit } from "./shared/npm-audit-decision.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";

const securityWorkflowName =
  /\b(security|audit|vulnerability|dependabot|snyk|trivy|secret|scan)\b/i;

const meta = {
  id: "npm-audit-in-ci",
  severity: "suggestion",
  confidence: "high",
  docsPath: "docs/rules/npm-audit-in-ci.md",
  scope: "all",
  maxFindings: 3,
} satisfies RuleMeta;

export const npmAuditInCiRule = {
  meta,
  check(workflow: AnyWorkflowDocument, _context: RuleContext) {
    // Trigger interpretation exists only for GitHub Actions. Other CI
    // documents are treated as ordinary pipelines.
    const isGithub = workflow.kind === "github-actions";
    const hasGithubPushOrPullRequest =
      isGithub && (workflowHasPushTrigger(workflow) || workflowHasPullRequestTrigger(workflow));
    const workflowIsSecurityNamed =
      isGithub && securityWorkflowName.test(workflow.name?.toLowerCase() ?? "");

    const findings: Diagnostic[] = [];
    for (const entry of collectCommandEntries(workflow)) {
      const hasAuditCommand = shellInvocations(entry.text, false).some(
        ([tool, action, ...args]) =>
          tool === "npm" &&
          action === "audit" &&
          args[0] !== "signatures" &&
          !args.some((arg) => ["--help", "-h", "--version"].includes(arg)),
      );
      const entryIsSecurityNamed =
        !isGithub &&
        (securityWorkflowName.test(entry.jobName) || securityWorkflowName.test(entry.stepName));

      if (
        !shouldFlagNpmAudit({
          isGithub,
          hasGithubPushOrPullRequest,
          workflowIsSecurityNamed,
          entryIsSecurityNamed,
          hasAuditCommand,
        })
      ) {
        continue;
      }

      findings.push(
        buildDiagnostic(workflow, meta, entry.node, {
          message: `Step "${entry.stepName}" runs \`npm audit\` on every push or PR.`,
          why: "npm audit queries the registry on every run and rarely produces actionable signal for routine CI. Renovate, Dependabot, and vendor security tools (Snyk, Trivy, etc.) provide better coverage without per-PR overhead.",
          suggestion:
            "Use Renovate or Dependabot for dependency advisories instead of npm audit in CI.",
          measurementHint:
            "Check the run duration of npm audit steps — it adds latency proportional to lockfile size even when no advisories exist.",
          aiHandoff: `Remove \`npm audit\` from ${workflow.relativePath} step "${entry.stepName}" and move it to a scheduled security workflow if needed.`,
          score: 30,
        }),
      );
    }

    return findings;
  },
};
