import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../../workflow.ts";
import { getRunsOnSpec } from "./runs-on-facts.ts";
import { jobRunsOnNamespaceRunner } from "./namespace-runs-on.ts";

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
  if (workflow.jobs.some((candidate) => getRunsOnSpec(candidate).isStandardHosted)) {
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
