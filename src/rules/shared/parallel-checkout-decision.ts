export interface ParallelCheckoutDecisionInput {
  readonly largeCheckout: boolean;
  readonly hostedLinuxOrMacos: boolean;
  readonly hasCheckout: boolean;
  readonly parallelCheckoutConfigured: boolean;
  readonly sparseCheckoutConfigured: boolean;
}

/** Whether a large checkout should recommend enabling Git parallel checkout. */
export function shouldRecommendParallelCheckout(input: ParallelCheckoutDecisionInput): boolean {
  return (
    input.largeCheckout &&
    input.hostedLinuxOrMacos &&
    input.hasCheckout &&
    !input.parallelCheckoutConfigured &&
    !input.sparseCheckoutConfigured
  );
}
