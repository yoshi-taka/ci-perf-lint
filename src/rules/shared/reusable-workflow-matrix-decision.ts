export interface ReusableMatrixDecisionInput {
  matrixPresent: boolean;
  multiLeg: boolean;
  matrixReferenced: boolean;
}

/**
 * Pure per-call decision for reusable-workflow-redundant-matrix. Kept separate
 * so the Boolean contract can be compared with a Z3 model.
 */
export function shouldFlagReusableMatrix(input: ReusableMatrixDecisionInput): boolean {
  return input.matrixPresent && input.multiLeg && !input.matrixReferenced;
}
