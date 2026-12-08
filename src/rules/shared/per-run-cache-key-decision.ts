export type PerRunCacheSeverity = "warning" | "suggestion" | "none";

export interface PerRunCacheKeyDecisionInput {
  dependencyCache: boolean;
  perRunKey: boolean;
  hasRestoreKeys: boolean;
}

/**
 * Pure severity decision for cache-key-per-run-value. Kept separate so the
 * Boolean contract can be compared with a Z3 model.
 */
export function perRunCacheKeySeverity(input: PerRunCacheKeyDecisionInput): PerRunCacheSeverity {
  if (!input.dependencyCache || !input.perRunKey) {
    return "none";
  }
  return input.hasRestoreKeys ? "suggestion" : "warning";
}
