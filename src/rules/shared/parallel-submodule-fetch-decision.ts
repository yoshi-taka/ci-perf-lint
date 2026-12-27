export interface ParallelSubmoduleFetchDecisionInput {
  readonly multipleSubmodules: boolean;
  readonly jobEnabled: boolean;
  readonly supportedHostedRunner: boolean;
  readonly checkoutFetchesSubmodules: boolean;
  readonly parallelFetchConfigured: boolean;
}

/** Whether a checkout with submodules should recommend parallel submodule fetching. */
export function shouldRecommendParallelSubmoduleFetch(
  input: ParallelSubmoduleFetchDecisionInput,
): boolean {
  return (
    input.multipleSubmodules &&
    input.jobEnabled &&
    input.supportedHostedRunner &&
    input.checkoutFetchesSubmodules &&
    !input.parallelFetchConfigured
  );
}
