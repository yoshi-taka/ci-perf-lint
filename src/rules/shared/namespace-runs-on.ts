import type { WorkflowJob } from "../../workflow.ts";
import { getRunsOnSpec } from "./runs-on-facts.ts";

const namespaceMachineLabel = /^nscloud-(?:ubuntu|windows|macos)-/;
const namespaceProfileLabel = /^namespace-profile-[a-z0-9_.-]+/;

/** Labels are lowercased by getRunsOnSpec; expressions are not resolved labels. */
function staticLabels(job: WorkflowJob): readonly string[] {
  return getRunsOnSpec(job).labels.filter((label) => !label.includes("${{"));
}

/** Static provider evidence only; a companion label alone does not identify the runner. */
export function jobRunsOnNamespaceRunner(job: WorkflowJob): boolean {
  return staticLabels(job).some(
    (label) => namespaceMachineLabel.test(label) || namespaceProfileLabel.test(label),
  );
}

/** Literal opt-outs: Remote Builders are disabled or an in-runner builder is requested. */
export function jobOptsOutOfNamespaceRemoteBuilders(job: WorkflowJob): boolean {
  return staticLabels(job).some(
    (label) =>
      label === "nscloud-no-remote-builders" || label.startsWith("nscloud-in-runner-builder"),
  );
}
