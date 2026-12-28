// Blood-only rules intentionally have no TypeScript implementation.
export const BLOOD_ONLY_RULE_IDS = [
  "prefer-reftable-checkout-for-many-refs",
  "prefer-submodule-filter-propagation",
  "missing-blood-cache",
] as const;

export const BLOOD_ONLY_RULES: ReadonlySet<string> = new Set(BLOOD_ONLY_RULE_IDS);
