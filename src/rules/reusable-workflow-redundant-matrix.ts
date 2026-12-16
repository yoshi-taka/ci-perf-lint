import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { getNode } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shouldFlagReusableMatrix } from "./shared/reusable-workflow-matrix-decision.ts";

const meta = {
  id: "reusable-workflow-redundant-matrix",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/reusable-workflow-redundant-matrix.md",
} satisfies RuleMeta;

function normalizePath(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLiteralScalar(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

const MAX_EXPANDED_LEGS = 4096;

/**
 * Number of legs for a fully literal matrix, or undefined when it cannot be
 * expanded statically. Exclusions are removed first, then each include entry
 * either augments an existing leg or becomes a new one.
 */
function literalMatrixLegCount(matrix: unknown): number | undefined {
  if (!isRecord(matrix)) {
    return undefined;
  }
  const axes: { name: string; values: unknown[] }[] = [];
  for (const [name, values] of Object.entries(matrix)) {
    if (name === "include" || name === "exclude") {
      continue;
    }
    if (!Array.isArray(values) || !values.every(isLiteralScalar)) {
      return undefined;
    }
    axes.push({ name, values });
  }
  const include = matrix.include;
  const exclude = matrix.exclude;
  if (
    (include !== undefined &&
      (!Array.isArray(include) ||
        !include.every(
          (entry) => isRecord(entry) && Object.values(entry).every(isLiteralScalar),
        ))) ||
    (exclude !== undefined &&
      (!Array.isArray(exclude) ||
        !exclude.every((entry) => isRecord(entry) && Object.values(entry).every(isLiteralScalar))))
  ) {
    return undefined;
  }

  let combinations: Record<string, unknown>[] = axes.length > 0 ? [{}] : [];
  for (const axis of axes) {
    if (combinations.length * axis.values.length > MAX_EXPANDED_LEGS) {
      return undefined;
    }
    combinations = combinations.flatMap((combination) =>
      axis.values.map((value) => ({ ...combination, [axis.name]: value })),
    );
  }
  for (const entry of (exclude ?? []) as Record<string, unknown>[]) {
    combinations = combinations.filter(
      (combination) => !Object.entries(entry).every(([key, value]) => combination[key] === value),
    );
  }

  const merged: Record<string, unknown>[] = [];
  const merges = (entry: Record<string, unknown>, target: Record<string, unknown>) =>
    Object.entries(entry).every(([key, value]) => !(key in target) || target[key] === value);
  for (const entry of (include ?? []) as Record<string, unknown>[]) {
    if (
      !combinations.some((combination) => merges(entry, combination)) &&
      !merged.some((combination) => merges(entry, combination))
    ) {
      merged.push({ ...entry });
    }
  }
  return combinations.length + merged.length;
}

// Axes that mean "run it again on purpose", such as flake sampling.
const repetitionAxisPattern = /(?:^|[-_])(?:run|repeat|iteration|attempt|retry|sample)(?:[-_]|$)/i;

function referencesMatrix(value: unknown, allowBare = false): boolean {
  if (typeof value === "string") {
    // `matrix`, `matrix.os`, `matrix['os']` and `toJSON(matrix)` all vary.
    return /\bmatrix\b/.test(value) && (allowBare || value.includes("${{"));
  }
  if (Array.isArray(value)) {
    return value.some((entry) => referencesMatrix(entry, allowBare));
  }
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some((entry) =>
      referencesMatrix(entry, allowBare),
    );
  }
  return false;
}

export const reusableWorkflowRedundantMatrixRule = {
  meta,
  check(workflow: WorkflowDocument, context: RuleContext) {
    const graph = context.reusableWorkflowGraph;
    if (!graph) {
      return [];
    }

    const diagnostics: Diagnostic[] = [];
    const emittedCallerJobs = new Set<string>();

    for (const edge of graph.calls) {
      if (edge.status !== "resolved" || !edge.resolvedDocument) {
        continue;
      }
      if (
        edge.callerDocument !== workflow &&
        normalizePath(edge.callerPath) !== normalizePath(workflow.relativePath)
      ) {
        continue;
      }
      if (emittedCallerJobs.has(edge.callerJobId)) {
        continue;
      }

      const job = workflow.jobs.find((candidate) => candidate.id === edge.callerJobId);
      if (!job || !job.usesReusableWorkflow) {
        continue;
      }

      const strategy = job.raw.strategy;
      const matrixRecord =
        strategy && typeof strategy === "object" && !Array.isArray(strategy)
          ? (strategy as Record<string, unknown>).matrix
          : undefined;
      const literalLegs = literalMatrixLegCount(matrixRecord);
      // A dynamic expression is still assumed multi-leg. A literal matrix uses
      // its actual leg count, and one that cannot be expanded is not asserted
      // to be multi-leg.
      const multiLeg =
        typeof matrixRecord === "string"
          ? true
          : literalLegs !== undefined
            ? literalLegs > 1
            : matrixRecord === undefined
              ? edge.matrix.axes.length === 0 || edge.matrix.axes.some((axis) => axis.count > 1)
              : false;
      const axisNames =
        matrixRecord && typeof matrixRecord === "object" && !Array.isArray(matrixRecord)
          ? Object.keys(matrixRecord as Record<string, unknown>).filter(
              (name) => name !== "include" && name !== "exclude",
            )
          : [];
      const repeatsOnPurpose =
        axisNames.length > 0 && axisNames.every((name) => repetitionAxisPattern.test(name));
      if (repeatsOnPurpose) {
        continue;
      }
      const matrixReferenced =
        referencesMatrix(job.raw.with) ||
        referencesMatrix(job.raw.secrets) ||
        referencesMatrix(job.raw.if, true);

      if (
        !shouldFlagReusableMatrix({
          matrixPresent: edge.matrix.present,
          multiLeg,
          matrixReferenced,
        })
      ) {
        continue;
      }

      const legCount = literalLegs;
      emittedCallerJobs.add(edge.callerJobId);

      diagnostics.push(
        buildDiagnostic(
          workflow,
          meta,
          getNode(job.node, "strategy") ?? getNode(job.node, "uses") ?? job.node,
          {
            message: `Job "${job.id}" fans out into ${legCount ?? "multiple"} matrix legs but none of its inputs, secrets or conditions use matrix values, so every leg calls "${edge.calleePath}" identically.`,
            why: "Each matrix leg is a separate invocation of the reusable workflow and is billed as its own set of jobs. With identical arguments the legs repeat exactly the same build and test work.",
            suggestion:
              "Reference a matrix value in `with:`, `secrets:` or the job condition, or remove the matrix and run the reusable workflow once.",
            measurementHint:
              "Compare the number of runs and total runner minutes for the same commit before and after, and confirm every intended matrix variation is still covered.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Either pass the matrix value into the called workflow, use it in the job condition, or drop the matrix. Do not change the callee workflow or its inputs.`,
            score: 58,
          },
        ),
      );
    }

    return diagnostics;
  },
};
