import type { Node } from "../../yaml/index.ts";
import type { WorkflowJob } from "../../workflow.ts";

interface ConditionSite {
  text: string;
  node: Node | undefined;
  scope: "job" | "step";
  label: string;
}

/** Every `if:` expression on a job or its steps, with its source node. */
export function conditionSites(job: WorkflowJob): ConditionSite[] {
  const sites: ConditionSite[] = [];
  if (typeof job.raw.if === "string") {
    sites.push({ text: job.raw.if, node: job.ifNode, scope: "job", label: "job" });
  }
  for (const step of job.steps) {
    if (typeof step.if !== "string") {
      continue;
    }
    sites.push({
      text: step.if,
      node: step.ifNode ?? step.node,
      scope: "step",
      label: step.name ?? step.uses ?? "step",
    });
  }
  return sites;
}
