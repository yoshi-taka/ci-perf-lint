export interface FastCacheActionDecisionInput {
  readonly usesCacheAction: boolean;
  readonly cacheActionRunsUnderMode: boolean;
  readonly usesFastCacheAction: boolean;
}

/** Whether a job should receive the Fast Cache Action recommendation. */
export function shouldPreferFastCacheAction(input: FastCacheActionDecisionInput): boolean {
  return input.usesCacheAction && input.cacheActionRunsUnderMode && !input.usesFastCacheAction;
}
