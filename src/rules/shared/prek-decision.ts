export interface PrekDecisionInput {
  usesPreCommitAction: boolean;
  runsPreCommit: boolean;
  usesPrekAction: boolean;
  runsPrek: boolean;
}

/**
 * Pure per-job decision for prefer-prek-over-pre-commit. Kept separate so the
 * Boolean contract can be compared with a Z3 model.
 */
export function shouldPreferPrek(input: PrekDecisionInput): boolean {
  const usesPreCommit = input.usesPreCommitAction || input.runsPreCommit;
  const usesPrek = input.usesPrekAction || input.runsPrek;
  return usesPreCommit && !usesPrek;
}
