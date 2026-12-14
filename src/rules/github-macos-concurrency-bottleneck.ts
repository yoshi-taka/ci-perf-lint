import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";

const meta = {
  id: "github-macos-concurrency-bottleneck",
  severity: "suggestion",
  confidence: "medium",
  docsPath: "docs/rules/github-macos-concurrency-bottleneck.md",
} satisfies RuleMeta;

const githubHostedMacos = /^macos-(?:latest|13|14|15|26)(?:-.*)?$/;

function isSelfHosted(runsOn: unknown): boolean {
  if (typeof runsOn === "string") {
    return /self-hosted/i.test(runsOn);
  }
  if (Array.isArray(runsOn)) {
    return runsOn.some((entry) => typeof entry === "string" && /self-hosted/i.test(entry));
  }
  return false;
}

function combinations(matrix: Record<string, unknown>): Record<string, unknown>[] {
  const keys = Object.keys(matrix).filter((key) => key !== "include" && key !== "exclude");
  const arrays = keys.map((key) => (Array.isArray(matrix[key]) ? matrix[key] : [matrix[key]]));
  let combos: Record<string, unknown>[] = [{}];
  for (let index = 0; index < keys.length; index++) {
    const next: Record<string, unknown>[] = [];
    for (const combo of combos) {
      for (const value of arrays[index]!) {
        next.push({ ...combo, [keys[index]!]: value });
      }
    }
    combos = next;
  }
  const excludes = Array.isArray(matrix.exclude) ? matrix.exclude : [];
  const bases = (keys.length === 0 ? [] : combos).filter(
    (combo) =>
      !excludes.some(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          Object.keys(entry).every((key) => combo[key] === (entry as Record<string, unknown>)[key]),
      ),
  );
  const includes = Array.isArray(matrix.include) ? matrix.include : [];
  const expanded = bases.map((base) => ({ ...base }));
  const standalone: Record<string, unknown>[] = [];
  for (const entry of includes) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const inc = entry as Record<string, unknown>;
    // GitHub adds an include entry to every base combination it does not
    // overwrite. A conflicting entry becomes its own standalone combination.
    let matched = false;
    for (let index = 0; index < bases.length; index++) {
      const base = bases[index]!;
      if (Object.keys(inc).every((key) => !(key in base) || base[key] === inc[key])) {
        // Match against original axis values, but retain earlier additions.
        // Include-only values may be overwritten by later include entries.
        Object.assign(expanded[index]!, inc);
        matched = true;
      }
    }
    if (!matched) {
      standalone.push({ ...inc });
    }
  }
  return [...expanded, ...standalone];
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

function resolveRunsOn(runsOn: unknown, combo: Record<string, unknown>): string[] {
  if (typeof runsOn === "string") {
    return [
      runsOn.replace(/\$\{\{\s*matrix\.(\w+)\s*\}\}/gi, (_, key: string) =>
        stringifyValue(combo[key] ?? ""),
      ),
    ];
  }
  if (Array.isArray(runsOn)) {
    return runsOn.flatMap((entry) => resolveRunsOn(entry, combo));
  }
  return [];
}

function maxParallelValue(strategy: unknown): number | undefined {
  if (!strategy || typeof strategy !== "object") {
    return undefined;
  }
  const value = (strategy as Record<string, unknown>)["max-parallel"];
  return typeof value === "number" ? value : undefined;
}

function macosLegCount(job: WorkflowJob): number {
  const strategy = job.raw.strategy;
  const matrix =
    strategy && typeof strategy === "object"
      ? (strategy as Record<string, unknown>).matrix
      : undefined;
  const combos =
    matrix && typeof matrix === "object" ? combinations(matrix as Record<string, unknown>) : [{}];
  let count = 0;
  for (const combo of combos) {
    const labels = resolveRunsOn(job.raw["runs-on"], combo);
    if (labels.some((label) => githubHostedMacos.test(label))) {
      count++;
    }
  }
  return count;
}

export const githubMacosConcurrencyBottleneckRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (job.usesReusableWorkflow) {
        return [];
      }
      const runsOn = job.raw["runs-on"];
      if (isSelfHosted(runsOn)) {
        return [];
      }
      const count = macosLegCount(job);
      if (count <= 5) {
        return [];
      }
      const maxParallel = maxParallelValue(job.raw.strategy);
      if (maxParallel !== undefined && maxParallel <= 5) {
        return [];
      }
      return [
        buildDiagnostic(workflow, meta, job.idNode ?? job.node, {
          message: `Job "${job.id}" can expand to ${count} macOS jobs, which exceeds the concurrent macOS runner ceiling.`,
          why: "GitHub documents a maximum of five concurrent macOS jobs on Free, Pro and Team plans. A matrix that produces more macOS legs queues them behind that ceiling, and larger runners do not raise the macOS limit.",
          suggestion:
            "Add `max-parallel: 5` (or split the matrix) so the workflow does not outrun the macOS runner ceiling. Consider fewer macOS versions or a self-hosted runner pool for sustained macOS load.",
          measurementHint:
            "Compare queue time and total wall-clock time with and without max-parallel. Confirm required checks and test coverage are unchanged.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and add max-parallel: 5 or reduce the macOS matrix. Preserve test coverage, publication and required checks. Do not raise concurrency beyond the plan's macOS limit.`,
          score: 55,
        }),
      ];
    });
  },
};
