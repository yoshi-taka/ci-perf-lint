export interface MatrixArtifactDecisionInput {
  hasMatrix: boolean;
  mayHaveMultipleLegs: boolean;
  uploadsArtifact: boolean;
  nameIsStatic: boolean;
  gatedByMatrix: boolean;
}

/**
 * Pure step-level decision for matrix-artifact-name-collision. Kept separate so
 * the Boolean contract can be compared with a Z3 model.
 */
export function shouldFlagMatrixArtifactName(input: MatrixArtifactDecisionInput): boolean {
  return (
    input.hasMatrix &&
    input.mayHaveMultipleLegs &&
    input.uploadsArtifact &&
    input.nameIsStatic &&
    !input.gatedByMatrix
  );
}
