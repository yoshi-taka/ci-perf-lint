import type { WorkflowDocument, WorkflowJob } from "../../workflow.ts";

const avreaRunnerLabelPattern = /^avrea-(?:ubuntu|windows|macos)-/i;
const matrixExpression = /\$\{\{\s*matrix\.([A-Za-z_][\w-]*)\s*\}\}/;

/** Avrea CI workflows live directly under `.avrea/workflows/`. */
export function isAvreaCiWorkflow(workflow: Pick<WorkflowDocument, "relativePath">): boolean {
  const normalized = workflow.relativePath.replace(/\\/g, "/");
  return /(?:^|\/)\.avrea\/workflows\//i.test(normalized);
}

/** Labels are lowercased by runs-on facts; expressions are not resolved labels. */
export function isAvreaRunnerLabel(label: string): boolean {
  return avreaRunnerLabelPattern.test(label.trim());
}

function matrixValues(job: WorkflowJob, key: string): string[] {
  const strategy = job.raw.strategy;
  const matrix =
    strategy && typeof strategy === "object"
      ? (strategy as Record<string, unknown>).matrix
      : undefined;
  if (!matrix || typeof matrix !== "object") {
    return [];
  }
  const record = matrix as Record<string, unknown>;
  const axis = record[key];
  const entries = Array.isArray(axis) ? axis : axis === undefined ? [] : [axis];
  const included = Array.isArray(record.include)
    ? record.include.flatMap((entry) =>
        entry && typeof entry === "object" && key in entry
          ? [(entry as Record<string, unknown>)[key]]
          : [],
      )
    : [];
  const values = [...entries, ...included].filter(
    (value): value is string | number | boolean =>
      typeof value === "string" || typeof value === "number" || typeof value === "boolean",
  );
  return [...new Set(values.map((value) => String(value).toLowerCase()))];
}

function expandMatrixLabel(label: string, job: WorkflowJob): string[] {
  const match = matrixExpression.exec(label);
  if (!match) {
    return [label];
  }
  const values = matrixValues(job, match[1]!);
  if (values.length === 0) {
    return [label];
  }
  return values.flatMap((value) =>
    expandMatrixLabel(
      `${label.slice(0, match.index)}${value}${label.slice(match.index + match[0].length)}`,
      job,
    ),
  );
}

/**
 * Static `runs-on` expansion. Unknown matrix axes stay as expressions so callers
 * can decline to infer a runner instead of guessing.
 */
export function runsOnLabelVariants(job: WorkflowJob): string[][] {
  const runsOn = job.raw["runs-on"];
  const labels =
    typeof runsOn === "string"
      ? [runsOn]
      : Array.isArray(runsOn)
        ? runsOn.filter((entry): entry is string => typeof entry === "string")
        : [];
  if (labels.length === 0) {
    return [];
  }
  let variants: string[][] = [[]];
  for (const label of labels) {
    const expanded = expandMatrixLabel(label, job);
    variants = variants.flatMap((prefix) => expanded.map((value) => [...prefix, value]));
  }
  return variants;
}

/**
 * True only when every static matrix variant names an Avrea runner. A mixed or
 * unresolved matrix is not treated as Avrea, so provider-specific advice stays
 * conservative.
 */
export function jobRunsOnAvreaRunner(job: WorkflowJob): boolean {
  const variants = runsOnLabelVariants(job);
  return variants.length > 0 && variants.every((labels) => labels.some(isAvreaRunnerLabel));
}

/** A `runs-on` map is a GitHub runner-group object, which Avrea CI does not support. */
export function jobUsesRunnerGroup(job: WorkflowJob): boolean {
  const runsOn = job.raw["runs-on"];
  return Boolean(
    runsOn && typeof runsOn === "object" && !Array.isArray(runsOn) && "group" in runsOn,
  );
}
