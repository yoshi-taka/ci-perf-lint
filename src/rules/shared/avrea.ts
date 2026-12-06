import type { WorkflowDocument, WorkflowJob } from "../../workflow.ts";
import { runsOnLabelVariants } from "./runs-on-forms.ts";
import { matchesRunnerProvider } from "./runner-provider-registry.ts";

export { runsOnLabelVariants };

/** Avrea CI workflows live directly under `.avrea/workflows/`. */
export function isAvreaCiWorkflow(workflow: Pick<WorkflowDocument, "relativePath">): boolean {
  const normalized = workflow.relativePath.replace(/\\/g, "/");
  return /(?:^|\/)\.avrea\/workflows\//i.test(normalized);
}

/** Labels are lowercased by runs-on facts; expressions are not resolved labels. */
export function isAvreaRunnerLabel(label: string): boolean {
  return matchesRunnerProvider(label.trim(), "avrea");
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
