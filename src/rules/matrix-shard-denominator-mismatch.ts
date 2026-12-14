import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shardDenominatorMismatches } from "./shared/shard-matrix-decision.ts";
import { shellExecutionTexts, stripDisplayCommandLines } from "./shared/shell-execution-text.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "matrix-shard-denominator-mismatch",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/matrix-shard-denominator-mismatch.md",
} satisfies RuleMeta;

const shardPattern = /--shard(?:=|\s+)\$\{\{\s*matrix\.([A-Za-z_][\w-]*)\s*\}\}\s*\/\s*(\d+)\b/gi;
const pytestSplitsBeforeGroup =
  /--splits\s+(\d+)\b[^\n]*--group\s+\$\{\{\s*matrix\.([A-Za-z_][\w-]*)\s*\}\}/gi;
const pytestGroupBeforeSplits =
  /--group\s+\$\{\{\s*matrix\.([A-Za-z_][\w-]*)\s*\}\}[^\n]*--splits\s+(\d+)\b/gi;

/** Values of a matrix axis, including include entries. Undefined when dynamic. */
function axisEntry(record: Record<string, unknown>, key: string): unknown {
  const match = Object.keys(record).find((candidate) => candidate.toLowerCase() === key);
  return match === undefined ? undefined : record[match];
}

function matrixAxisValues(job: WorkflowJob, key: string): string[] | undefined {
  const strategy = job.raw.strategy;
  const matrix =
    strategy && typeof strategy === "object"
      ? (strategy as Record<string, unknown>).matrix
      : undefined;
  if (!matrix || typeof matrix !== "object" || Array.isArray(matrix)) {
    return undefined;
  }

  const record = matrix as Record<string, unknown>;
  if (
    Array.isArray(record.exclude) &&
    record.exclude.some(
      (entry) => entry && typeof entry === "object" && key in (entry as Record<string, unknown>),
    )
  ) {
    return undefined;
  }

  const axis = axisEntry(record, key);
  const base = Array.isArray(axis) ? axis : axis === undefined ? [] : [axis];
  const included = Array.isArray(record.include)
    ? record.include.flatMap((entry) =>
        entry && typeof entry === "object"
          ? [axisEntry(entry as Record<string, unknown>, key)].filter(
              (value) => value !== undefined,
            )
          : [],
      )
    : [];
  const values = [...base, ...included];
  if (
    values.some(
      (value) =>
        (typeof value !== "string" && typeof value !== "number") ||
        (typeof value === "string" && value.includes("${{")),
    )
  ) {
    return undefined;
  }

  const unique = [...new Set(values.map(String))];
  return unique.length > 0 ? unique : undefined;
}

interface Mismatch {
  axis: string;
  denominator: number;
  count: number;
}

export const matrixShardDenominatorMismatchRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }

      const mismatches: Mismatch[] = [];
      let anchor: WorkflowStep | undefined;

      for (const step of job.steps) {
        if (stepIsStaticallyDisabled(step) || typeof step.run !== "string") {
          continue;
        }

        for (const text of shellExecutionTexts(step.run)) {
          const commandText = stripDisplayCommandLines(text);
          const candidates: { axis: string; denominator: number }[] = [];
          for (const match of commandText.matchAll(shardPattern)) {
            candidates.push({ axis: match[1]!.toLowerCase(), denominator: Number(match[2]) });
          }
          for (const match of commandText.matchAll(pytestSplitsBeforeGroup)) {
            candidates.push({ axis: match[2]!.toLowerCase(), denominator: Number(match[1]) });
          }
          for (const match of commandText.matchAll(pytestGroupBeforeSplits)) {
            candidates.push({ axis: match[1]!.toLowerCase(), denominator: Number(match[2]) });
          }

          for (const candidate of candidates) {
            const count = matrixAxisValues(job, candidate.axis)?.length;
            if (!shardDenominatorMismatches(candidate.denominator, count)) {
              continue;
            }
            anchor ??= step;
            mismatches.push({ ...candidate, count: count! });
          }
        }
      }

      const first = mismatches[0];
      if (!first || !anchor) {
        continue;
      }

      const details = [
        ...new Set(
          mismatches.map(
            (mismatch) =>
              `"${mismatch.axis}" has ${mismatch.count} values but the command shards into ${mismatch.denominator}`,
          ),
        ),
      ];

      findings.push(
        buildDiagnostic(workflow, meta, anchor.runNode ?? anchor.node, {
          message: `Job "${job.id}" shards tests with a denominator that does not match the matrix: ${details.join("; ")}.`,
          why: "The matrix runs one job per shard value. A larger denominator leaves the shards above the matrix size unexecuted; a smaller one runs some tests more than once. Both hide or duplicate test work.",
          suggestion:
            "Keep the shard index and the denominator from one source: use the matrix axis length as the denominator, or derive both from the same matrix expression.",
          measurementHint:
            "Compare the number of executed tests in the merged report with the unsharded run, and check that every shard index appears exactly once.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Make the shard denominator equal the number of values in the shard matrix axis, or compute both from one expression. Do not change the test command or the shard list.`,
          score: 60,
        }),
      );
    }

    return findings;
  },
};
