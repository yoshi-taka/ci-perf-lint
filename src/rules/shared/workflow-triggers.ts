import type { WorkflowDocument } from "../../workflow.ts";
import { getTriggerFacts } from "./trigger-facts.ts";
import type { ActivationSurface } from "./trigger-facts.ts";

interface TriggerSemantics {
  readonly activationSurface: ActivationSurface;
  readonly hasPush: boolean;
  readonly hasPullRequest: boolean;
  readonly hasSchedule: boolean;
  readonly isManualOnly: boolean;
  readonly hasTagOnlyPush: boolean;
  readonly hasBranchPush: boolean;
  readonly hasTriggerPathFilter: boolean;
  readonly hasNonCodeIgnore: boolean;
  readonly hasWorkflowDispatch: boolean;
  readonly hasWorkflowCall: boolean;
  readonly hasWorkflowRun: boolean;
  readonly scheduleCrons: readonly string[];
}

export function getTriggerSemantics(workflow: WorkflowDocument): TriggerSemantics {
  const tf = getTriggerFacts(workflow);
  return {
    activationSurface: tf.activationSurface,
    hasPush: tf.hasPush,
    hasPullRequest: tf.hasPullRequest,
    hasSchedule: tf.hasSchedule,
    isManualOnly: tf.isManualOnly,
    hasTagOnlyPush: tf.push.hasTagOnly,
    hasBranchPush: tf.push.hasBranchPush,
    hasTriggerPathFilter: tf.hasTriggerPathFilter,
    hasNonCodeIgnore: tf.hasNonCodeIgnore,
    hasWorkflowDispatch: tf.hasWorkflowDispatch,
    hasWorkflowCall: tf.hasWorkflowCall,
    hasWorkflowRun: tf.hasWorkflowRun,
    scheduleCrons: [...tf.scheduleCrons],
  };
}

/**
 * `pull_request` is configured only for the `closed` type, so it fires once
 * when a PR is closed or merged rather than on every push to the PR branch.
 */
export function pullRequestTriggersOnlyOnClosed(workflow: WorkflowDocument): boolean {
  const on = workflow.on;
  if (!on || typeof on !== "object" || Array.isArray(on)) {
    return false;
  }
  const pullRequest = (on as Record<string, unknown>).pull_request;
  if (!pullRequest || typeof pullRequest !== "object" || Array.isArray(pullRequest)) {
    return false;
  }
  const types = (pullRequest as Record<string, unknown>).types;
  return (
    Array.isArray(types) &&
    types.length > 0 &&
    types.every((type) => typeof type === "string" && type === "closed")
  );
}

export function workflowPullRequestTriggersOnlyOnClosed(workflow: WorkflowDocument): boolean {
  const tf = getTriggerFacts(workflow);
  if (!tf.hasPullRequest || tf.hasPush) {
    return false;
  }
  return pullRequestTriggersOnlyOnClosed(workflow);
}

export function workflowHasManualOnlyTrigger(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).isManualOnly;
}

export function workflowHasScheduleTrigger(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).hasSchedule;
}

export function getWorkflowScheduleCrons(workflow: WorkflowDocument): string[] {
  return [...getTriggerFacts(workflow).scheduleCrons];
}

export function workflowHasTriggerPathFilter(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).hasTriggerPathFilter;
}

export function workflowHasPushTrigger(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).hasPush;
}

export function workflowHasPullRequestTrigger(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).hasPullRequest;
}

export function workflowHasTagOnlyPushTrigger(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).push.hasTagOnly;
}

export function workflowHasBranchPushTrigger(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).push.hasBranchPush;
}

export function workflowHasNonCodeIgnore(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).hasNonCodeIgnore;
}
