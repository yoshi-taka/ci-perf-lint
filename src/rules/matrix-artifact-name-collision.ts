import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  matrixConditionNarrowsToOneLeg,
  shouldFlagMatrixArtifactName,
} from "./shared/matrix-artifact-decision.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "matrix-artifact-name-collision",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/matrix-artifact-name-collision.md",
} satisfies RuleMeta;

function matrixValue(job: WorkflowJob): unknown {
  const strategy = job.raw.strategy;
  return strategy && typeof strategy === "object"
    ? (strategy as Record<string, unknown>).matrix
    : undefined;
}

function matrixShape(job: WorkflowJob): { present: boolean; mayHaveMultipleLegs: boolean } {
  const matrix = matrixValue(job);

  if (typeof matrix === "string") {
    return { present: matrix.trim().length > 0, mayHaveMultipleLegs: true };
  }
  if (!matrix || typeof matrix !== "object" || Array.isArray(matrix)) {
    return { present: false, mayHaveMultipleLegs: false };
  }

  const record = matrix as Record<string, unknown>;
  let baseLegs = 1;
  let hasBaseAxis = false;
  for (const [key, value] of Object.entries(record)) {
    if (key === "include" || key === "exclude") {
      continue;
    }
    hasBaseAxis = true;
    if (typeof value === "string" && value.includes("${{")) {
      return { present: true, mayHaveMultipleLegs: true };
    }
    if (Array.isArray(value)) {
      baseLegs *= Math.max(1, value.length);
    }
  }
  const included = Array.isArray(record.include) ? record.include.length : 0;
  const legs = hasBaseAxis ? baseLegs : included;
  return {
    present: true,
    mayHaveMultipleLegs: Math.max(legs, included) > 1,
  };
}

function uploadsArtifact(step: WorkflowStep): boolean {
  return (step.uses ?? "").toLowerCase().startsWith("actions/upload-artifact@");
}

function artifactName(step: WorkflowStep): string {
  const name = step.with?.name;
  return typeof name === "string" && name.length > 0 ? name : "artifact";
}

function nameIsStatic(step: WorkflowStep): boolean {
  const name = step.with?.name;
  return name === undefined || (typeof name === "string" && !name.includes("${{"));
}

function mentionsMatrix(text: string | undefined): boolean {
  return typeof text === "string" && /\bmatrix\./i.test(text);
}

export const matrixArtifactNameCollisionRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }

      const matrix = matrixShape(job);
      const matrixRecord = matrixValue(job);
      const jobIf = typeof job.raw.if === "string" ? job.raw.if : undefined;
      const jobNarrowsToOneLeg = matrixConditionNarrowsToOneLeg(matrixRecord, [jobIf]);
      const offenders: { step: WorkflowStep; name: string }[] = [];

      for (const step of job.steps) {
        if (stepIsStaticallyDisabled(step)) {
          continue;
        }
        const stepIf = typeof step.if === "string" ? step.if : undefined;
        const gatedByMatrix =
          (mentionsMatrix(jobIf) || mentionsMatrix(stepIf)) &&
          (jobNarrowsToOneLeg || matrixConditionNarrowsToOneLeg(matrixRecord, [jobIf, stepIf]));
        const flagged = shouldFlagMatrixArtifactName({
          hasMatrix: matrix.present,
          mayHaveMultipleLegs: matrix.mayHaveMultipleLegs,
          uploadsArtifact: uploadsArtifact(step),
          nameIsStatic: nameIsStatic(step),
          gatedByMatrix,
        });
        if (flagged) {
          offenders.push({ step, name: artifactName(step) });
        }
      }

      if (offenders.length === 0) {
        continue;
      }

      const names = [...new Set(offenders.map((offender) => offender.name))];
      findings.push(
        buildDiagnostic(
          workflow,
          meta,
          offenders[0]!.step.withNode ?? offenders[0]!.step.usesNode ?? offenders[0]!.step.node,
          {
            message: `Job "${job.id}" uploads artifacts named ${names.map((name) => `"${name}"`).join(", ")} from a matrix without a matrix value in the name.`,
            why: "Every matrix leg that reaches the step uses the same artifact name. upload-artifact v4 and later treat an artifact as immutable, so another leg cannot add to it: the upload fails or later legs lose their files.",
            suggestion:
              "Include a matrix value in the artifact name, for example `name: report-${{ matrix.os }}`, or gate the step to a single matrix leg.",
            measurementHint:
              "Check the workflow run for failed or overwritten artifact uploads, then compare the number of legs with the number of distinct artifact names.",
            aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Add the distinguishing matrix value to each artifact name (${names.join(", ")}) or gate the step to one leg. Do not change the uploaded paths.`,
            score: 50,
          },
        ),
      );
    }

    return findings;
  },
};
