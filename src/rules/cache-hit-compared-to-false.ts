import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { conditionSites } from "./shared/condition-sites.ts";
import {
  cacheHitComparisonIsBroken,
  classifyComparisonLiteral,
} from "./shared/ci-condition-literals.ts";
import { jobIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "cache-hit-compared-to-false",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/cache-hit-compared-to-false.md",
} satisfies RuleMeta;

const cacheHitComparedToFalse =
  /\b(?:steps\.[A-Za-z_][\w-]*|needs\.[A-Za-z_][\w-]*)\.outputs\.cache-hit\s*(?:==|!=)\s*('false'|"false"|false\b)/gi;

export const cacheHitComparedToFalseRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }

      const matches: { reference: string; node: typeof job.ifNode | undefined }[] = [];
      for (const site of conditionSites(job)) {
        for (const match of site.text.matchAll(cacheHitComparedToFalse)) {
          const literal = classifyComparisonLiteral(match[1]!);
          if (!cacheHitComparisonIsBroken(literal)) {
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
          message: `Job "${job.id}" compares ${references.map((reference) => `\`${reference}\``).join(", ")} to false, but cache-hit is 'true' or empty.`,
          why: "actions/cache and setup-* actions set `cache-hit` to 'true' on a hit and an empty string on a miss; there is no 'false' value. `== 'false'` never runs and `!= 'false'` always runs, so the guarded step does the opposite of the intent.",
          suggestion: "Use `!= 'true'` to run on a cache miss or `== 'true'` to run on a hit.",
          measurementHint:
            "Check whether the guarded step now runs on a cache miss and still skips on a hit; compare its duration and cache-hit logs.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" conditions. Replace the cache-hit comparison with != 'true' or == 'true' as intended. Do not change cache keys or paths.`,
          score: 55,
        }),
      );
    }

    return findings;
  },
};
