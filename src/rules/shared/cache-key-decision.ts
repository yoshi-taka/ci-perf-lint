export type OutputKeyResolution = "os-discriminating" | "missing-os" | "unknown";

export interface CacheKeyDecisionInput {
  multiOs: boolean;
  cacheAllowed: boolean;
  gated: boolean;
  osDiscriminating: boolean;
  hasStepOutputReference: boolean;
  outputResolution: OutputKeyResolution;
}

/**
 * Pure step-level decision for cache-key-missing-runner-os. Kept separate so
 * the Boolean contract can be compared with a Z3 model.
 */
export function shouldFlagCacheKey(input: CacheKeyDecisionInput): boolean {
  if (!input.multiOs || !input.cacheAllowed || input.gated || input.osDiscriminating) {
    return false;
  }
  return !input.hasStepOutputReference || input.outputResolution === "missing-os";
}
