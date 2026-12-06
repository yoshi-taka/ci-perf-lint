import type { WorkflowJob } from "../../workflow.ts";
import { getRunsOnSpec } from "./runs-on-facts.ts";
import { matchesRunnerProvider } from "./runner-provider-registry.ts";

/** Labels are lowercased by getRunsOnSpec; expressions are not resolved labels. */
function staticLabels(job: WorkflowJob): readonly string[] {
  return getRunsOnSpec(job).labels.filter((label) => !label.includes("${{"));
}

export function isNamespaceRunnerLabel(label: string): boolean {
  return matchesRunnerProvider(label, "namespace");
}

/** Static provider evidence only; a companion label alone does not identify the runner. */
export function jobRunsOnNamespaceRunner(job: WorkflowJob): boolean {
  return staticLabels(job).some(isNamespaceRunnerLabel);
}

/** Literal opt-outs: Remote Builders are disabled or an in-runner builder is requested. */
export function jobOptsOutOfNamespaceRemoteBuilders(job: WorkflowJob): boolean {
  return staticLabels(job).some(
    (label) =>
      label === "nscloud-no-remote-builders" || label.startsWith("nscloud-in-runner-builder"),
  );
}
