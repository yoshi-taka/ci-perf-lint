import type { WorkflowJob } from "../../workflow.ts";

interface RunsOnForm {
  readonly labels: readonly string[];
  readonly group?: string;
}

const matrixExpression = /\$\{\{\s*matrix\.([A-Za-z_][\w-]*)\s*\}\}/i;

function axisEntry(record: Record<string, unknown>, key: string): unknown {
  const match = Object.keys(record).find((candidate) => candidate.toLowerCase() === key);
  return match === undefined ? undefined : record[match];
}

function matrixValues(job: WorkflowJob, key: string): string[] {
  const lowerKey = key.toLowerCase();
  const strategy = job.raw.strategy;
  const matrix =
    strategy && typeof strategy === "object"
      ? (strategy as Record<string, unknown>).matrix
      : undefined;
  if (!matrix || typeof matrix !== "object") {
    return [];
  }
  const record = matrix as Record<string, unknown>;
  const axis = axisEntry(record, lowerKey);
  const entries = Array.isArray(axis) ? axis : axis === undefined ? [] : [axis];
  const included = Array.isArray(record.include)
    ? record.include.flatMap((entry) =>
        entry && typeof entry === "object"
          ? [axisEntry(entry as Record<string, unknown>, lowerKey)].filter(
              (value) => value !== undefined,
            )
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

function expandForm(form: RunsOnForm, job: WorkflowJob): RunsOnForm[] {
  let variants: string[][] = [[]];
  for (const label of form.labels) {
    const expanded = expandMatrixLabel(label, job);
    variants = variants.flatMap((prefix) => expanded.map((value) => [...prefix, value]));
  }
  return variants.map((labels) => ({ labels, group: form.group }));
}

function stringEntries(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }
  return [];
}

/**
 * Static `runs-on` forms: a string, a label array, or a GitHub runner-group
 * object with `group` and/or `labels`. Matrix expressions are expanded when
 * the matrix values are statically known.
 */
export function runsOnForms(job: WorkflowJob): RunsOnForm[] {
  const runsOn = job.raw["runs-on"];
  if (typeof runsOn === "string" || Array.isArray(runsOn)) {
    const labels = stringEntries(runsOn);
    return labels.length > 0 ? expandForm({ labels }, job) : [];
  }
  if (!runsOn || typeof runsOn !== "object") {
    return [];
  }
  const record = runsOn as Record<string, unknown>;
  const labels = stringEntries(record.labels);
  const group = typeof record.group === "string" ? record.group : undefined;
  if (labels.length === 0) {
    return group ? [{ labels: [], group }] : [];
  }
  return expandForm({ labels, group }, job);
}

/**
 * Static `runs-on` label variants for string and array forms. Kept for
 * compatibility with the Avrea runner rules; runner-group objects are handled
 * separately by `runsOnForms`.
 */
export function runsOnLabelVariants(job: WorkflowJob): string[][] {
  const runsOn = job.raw["runs-on"];
  const labels = stringEntries(runsOn);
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
