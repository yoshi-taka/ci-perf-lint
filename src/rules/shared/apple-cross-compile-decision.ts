export interface AppleCrossCompileDecisionInput {
  readonly hostedMacos: boolean;
  readonly buildOnly: boolean;
  readonly explicitAppleCrossTarget: boolean;
  readonly noMacSpecificWork: boolean;
  readonly noOpaqueExecution: boolean;
}

/** Whether a hosted macOS job should receive the Linux cross-compile warning. */
export function shouldFlagAppleCrossCompileOnMacos(input: AppleCrossCompileDecisionInput): boolean {
  return (
    input.hostedMacos &&
    input.buildOnly &&
    input.explicitAppleCrossTarget &&
    input.noMacSpecificWork &&
    input.noOpaqueExecution
  );
}
