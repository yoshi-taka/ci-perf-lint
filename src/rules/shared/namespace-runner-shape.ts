import type { WorkflowJob } from "../../workflow.ts";
import { getRunsOnSpec } from "./runs-on-facts.ts";

export interface NamespaceShape {
  readonly label: string;
  readonly os: "ubuntu" | "windows";
  readonly vcpu: number;
  readonly memoryGb: number;
  readonly units: number;
  readonly recommended: string;
  /** The resource the billed standard shape provides more of. */
  readonly shortfall: "vcpu" | "memory";
}

/** Standard Linux/Windows shapes are 1 vCPU : 2 GB, priced in matching units. */
const standardUnits = new Set([1, 2, 4, 8, 16, 32]);

const machineLabel =
  /^nscloud-(ubuntu|windows)-[0-9][0-9.]*-(?:amd64|arm64)-([0-9]+)x([0-9]+)(?:-with-(?:cache|features|builders))*(?:;.*)?$/;

/** Only a static Linux/Windows machine label resolves to a priced shape. */
export function namespaceRunnerShape(job: WorkflowJob): NamespaceShape | undefined {
  const labels = getRunsOnSpec(job).labels;
  if (labels.some((label) => label.includes("linux-on-apple-silicon"))) {
    return undefined;
  }
  for (const label of labels) {
    const match = machineLabel.exec(label);
    if (!match) {
      continue;
    }
    const [, os, cpuText, memoryText] = match;
    const vcpu = Number(cpuText);
    const memoryGb = Number(memoryText);
    if (!Number.isSafeInteger(vcpu) || !Number.isSafeInteger(memoryGb) || memoryGb % 2 !== 0) {
      continue;
    }
    const units = Math.max(vcpu, memoryGb / 2);
    if (!standardUnits.has(units) || units >= 64 || vcpu >= 64) {
      continue;
    }
    const recommended = `${units}x${units * 2}`;
    if (`${vcpu}x${memoryGb}` === recommended) {
      continue;
    }
    return {
      label,
      os: os as "ubuntu" | "windows",
      vcpu,
      memoryGb,
      units,
      recommended,
      shortfall: vcpu < units ? "vcpu" : "memory",
    };
  }
  return undefined;
}
