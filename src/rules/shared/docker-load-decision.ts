export interface DockerLoadDecisionInput {
  loadsImage: boolean;
  resolvedTags: boolean;
  usedLater: boolean;
}

/**
 * Pure decision for docker-build-load-true-unnecessary. Kept separate so the
 * Boolean contract can be compared with a Z3 model.
 */
export function shouldFlagUnusedLoadedImage(input: DockerLoadDecisionInput): boolean {
  return input.loadsImage && input.resolvedTags && !input.usedLater;
}
