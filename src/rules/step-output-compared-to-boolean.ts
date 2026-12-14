import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { conditionSites } from "./shared/condition-sites.ts";
import {
  classifyComparisonLiteral,
  stepOutputBooleanComparisonIsBroken,
} from "./shared/ci-condition-literals.ts";
import { jobIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "step-output-compared-to-boolean",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/step-output-compared-to-boolean.md",
} satisfies RuleMeta;

const stepOutputComparedToBoolean =
  /\b(?:steps\.[A-Za-z_][\w-]*|needs\.[A-Za-z_][\w-]*)\.outputs\.([A-Za-z_][\w-]*)\s*(?:==|!=)\s*(true|false)\b/gi;

export const stepOutputComparedToBooleanRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }

      const matches: { reference: string; node: typeof job.ifNode | undefined }[] = [];
      for (const site of conditionSites(job)) {
        for (const match of site.text.matchAll(stepOutputComparedToBoolean)) {
          const outputName = match[1]!;
          const literal = classifyComparisonLiteral(match[2]!);
          // `cache-hit == false` belongs to the dedicated cache-hit rule; its
          // unquoted `true` is a string/Boolean type error like any output.
          if (outputName.toLowerCase() === "cache-hit" && literal === "boolean-false") {
            continue;
          }
          if (!stepOutputBooleanComparisonIsBroken(literal)) {
            continue;
          }
          matches.push({
            reference: match[0].replace(/\s*(?:==|!=).*$/, "").trim(),
            node: site.node,
          });
        }
      }

      if (matches.length === 0) {
        continue;
      }

      const references = [...new Set(matches.map((match) => match.reference))];
      findings.push(
        buildDiagnostic(workflow, meta, matches[0]!.node ?? job.node, {
          message: `Job "${job.id}" compares ${references.map((reference) => `\`${reference}\``).join(", ")} to an unquoted boolean, but step and job outputs are strings.`,
          why: "GitHub Actions step outputs are always strings. Comparing a string output with an unquoted `true` or `false` compares a string with a Boolean, so the condition usually evaluates false regardless of the output value.",
          suggestion:
            "Compare with the quoted string (`== 'true'`) or parse the output explicitly with `fromJSON(...)` when it contains JSON.",
          measurementHint:
            "Check that the guarded step runs exactly when the producing step writes the expected output, and compare the before/after job duration.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" conditions. Quote the compared output value or use fromJSON, and keep the producing step's output format unchanged.`,
          score: 50,
        }),
      );
    }

    return findings;
  },
};
