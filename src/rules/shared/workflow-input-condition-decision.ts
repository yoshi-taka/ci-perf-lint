export type DeclaredInputType = "boolean" | "number" | "string" | "unknown";

export type InputUsage = "bare" | "string-literal" | "boolean-literal" | "number-literal" | "other";

interface InputConditionDecisionInput {
  declaredType: DeclaredInputType;
  usage: InputUsage;
  /** The reference used github.event.inputs, which stringifies booleans. */
  viaEventInputs: boolean;
}

/**
 * Pure decision for workflow-input-condition-type. `github.event.inputs`
 * converts boolean inputs to strings, and a quoted literal is a string while a
 * bare true/false is a Boolean.
 */
export function workflowInputConditionIsBroken(input: InputConditionDecisionInput): boolean {
  if (input.declaredType === "boolean") {
    // github.event.inputs is already a string, so comparing it with 'true'
    // is the correct workaround; a bare or Boolean comparison is not.
    return input.viaEventInputs
      ? input.usage === "bare" || input.usage === "boolean-literal"
      : input.usage === "string-literal";
  }
  if (input.declaredType === "string") {
    return input.usage === "boolean-literal";
  }
  return false;
}
