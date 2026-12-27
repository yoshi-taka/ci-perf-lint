import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { getNode } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shouldFlagReusableMatrix } from "./shared/reusable-workflow-matrix-decision.ts";
import {
  expandMatrixCombinations,
  matrixExpansionIsUnresolved,
} from "./shared/matrix-expansion.ts";

const meta = {
  id: "reusable-workflow-redundant-matrix",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/reusable-workflow-redundant-matrix.md",
} satisfies RuleMeta;

function normalizePath(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function isMatrixRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
      const dynamicMatrix =
        typeof matrixRecord === "string" ||
        (isMatrixRecord(matrixRecord) && matrixExpansionIsUnresolved(matrixRecord));
      const combinations =
        isMatrixRecord(matrixRecord) && !dynamicMatrix
          ? expandMatrixCombinations(matrixRecord)
          : undefined;
      const literalLegs = combinations?.length;
      // A dynamic matrix is still assumed multi-leg. A literal matrix uses its
      // actual leg count, including include-only matrices and object-valued axes.
      const multiLeg = dynamicMatrix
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
