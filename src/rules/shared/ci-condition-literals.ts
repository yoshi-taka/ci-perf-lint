export type ComparisonLiteral =
  "string-true" | "string-false" | "boolean-true" | "boolean-false" | "other";

export function classifyComparisonLiteral(raw: string): ComparisonLiteral {
  // Expression string comparison is OrdinalIgnoreCase, so 'False' is the
  // same literal as 'false'.
  const value = raw.trim().toLowerCase();
  if (value === "'true'" || value === '"true"') {
    return "string-true";
  }
  if (value === "'false'" || value === '"false"') {
    return "string-false";
  }
  if (value === "true") {
    return "boolean-true";
  }
  if (value === "false") {
    return "boolean-false";
  }
  return "other";
}

/**
 * `cache-hit` is `'true'` or an empty string. Comparing it with any form of
 * false can never take the intended branch.
 */
export function cacheHitComparisonIsBroken(literal: ComparisonLiteral): boolean {
  return literal === "string-false" || literal === "boolean-false";
}

/** Step and job outputs are strings, so an unquoted Boolean is the wrong type. */
export function stepOutputBooleanComparisonIsBroken(literal: ComparisonLiteral): boolean {
  return literal === "boolean-true" || literal === "boolean-false";
}
