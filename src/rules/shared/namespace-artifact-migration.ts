import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../../workflow.ts";
import { getRunsOnSpec, isStandardHostedLabelList } from "./runs-on-facts.ts";
import { isNamespaceRunnerLabel, jobRunsOnNamespaceRunner } from "./namespace-runs-on.ts";

function usesGithubUpload(step: WorkflowStep): boolean {
  return /^actions\/upload-artifact@/i.test(step.uses ?? "");
}

function usesGithubDownload(step: WorkflowStep): boolean {
  return /^actions\/download-artifact@/i.test(step.uses ?? "");
}

function usesReleasePublishing(step: WorkflowStep): boolean {
  return (
    /^(?:softprops\/action-gh-release|ncipollo\/release-action|actions\/upload-release-asset)@/i.test(
      step.uses ?? "",
    ) || /\bgh release (?:upload|create|edit)\b/i.test(step.run ?? "")
  );
}

/** Only a literal artifact name can be matched to a consumer. */
function artifactName(step: WorkflowStep): string | undefined {
  const name = step.with?.name;
  if (name === undefined) {
    return "artifact";
  }
  return typeof name === "string" && !name.includes("${{") ? name : undefined;
}

function usesCrossRunDownload(step: WorkflowStep): boolean {
  return (
    usesGithubDownload(step) &&
    ["github-token", "repository", "run-id", "run-name"].some(
      (key) => step.with?.[key] !== undefined,
    )
  );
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

function runsOnVariants(job: WorkflowJob): string[][] {
  const runsOn = job.raw["runs-on"];
  const labels =
    typeof runsOn === "string"
      ? [runsOn]
      : Array.isArray(runsOn)
        ? runsOn.filter((entry): entry is string => typeof entry === "string")
        : [];
  let variants: string[][] = [[]];
  for (const label of labels) {
    const expanded = expandMatrixLabel(label, job);
    variants = variants.flatMap((prefix) => expanded.map((value) => [...prefix, value]));
  }
  return variants;
}

/** A matrix may resolve an expression to a GitHub-hosted runner. */
function jobMayRunOnStandardHosted(job: WorkflowJob): boolean {
  return (
    getRunsOnSpec(job).isStandardHosted ||
    runsOnVariants(job).some((labels) => isStandardHostedLabelList(labels))
  );
}

/**
 * Any matrix leg that is not a static Namespace label may consume the artifact
 * outside Namespace storage and cannot read the migrated artifact.
 */
function jobMayRunOutsideNamespace(job: WorkflowJob): boolean {
  if (jobRunsOnNamespaceRunner(job)) {
    return false;
  }
  return !runsOnVariants(job).every((labels) => labels.every(isNamespaceRunnerLabel));
}

/**
 * Static evidence is only strong enough when a literal artifact name is both
 * uploaded and downloaded by Namespace jobs in the same workflow. Otherwise
 * the artifact may be read from GitHub's UI or by an unobserved consumer.
 */
export function isNamespaceArtifactMigrationJob(
  workflow: WorkflowDocument,
  job: WorkflowJob,
): boolean {
  if (
    job.usesReusableWorkflow ||
    !jobRunsOnNamespaceRunner(job) ||
    getRunsOnSpec(job).usesContainer ||
    job.steps.some(usesReleasePublishing) ||
    job.steps.some((step) =>
      /^namespace-actions\/(?:upload|download)-artifact@/i.test(step.uses ?? ""),
    ) ||
    job.steps.some(usesCrossRunDownload)
  ) {
    return false;
  }
  if (workflow.jobs.some(jobMayRunOnStandardHosted)) {
    return false;
  }
  if (workflow.jobs.some((candidate) => candidate.steps.some(usesReleasePublishing))) {
    return false;
  }
  const uploaded = new Set<string>();
  const downloaded = new Set<string>();
  for (const candidate of workflow.jobs) {
    if (!jobRunsOnNamespaceRunner(candidate)) {
      continue;
    }
    for (const step of candidate.steps) {
      if (usesGithubUpload(step)) {
        const name = artifactName(step);
        if (name) {
          uploaded.add(name);
        }
      }
      if (usesGithubDownload(step)) {
        const name = artifactName(step);
        if (name) {
          downloaded.add(name);
        }
      }
    }
  }
  const sharedNames = new Set([...uploaded].filter((name) => downloaded.has(name)));
  const consumedOutsideNamespace = workflow.jobs.some(
    (candidate) =>
      jobMayRunOutsideNamespace(candidate) &&
      candidate.steps.some((step) => {
        if (!usesGithubDownload(step) || usesCrossRunDownload(step)) {
          return false;
        }
        const name = artifactName(step);
        return name !== undefined && sharedNames.has(name);
      }),
  );
  if (consumedOutsideNamespace) {
    return false;
  }
  return job.steps.some(
    (step) =>
      (usesGithubUpload(step) || usesGithubDownload(step)) &&
      (() => {
        const name = artifactName(step);
        return name ? uploaded.has(name) && downloaded.has(name) : false;
      })(),
  );
}

export { usesGithubUpload, usesGithubDownload };
