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
 * `cache-hit` is a string ('true' or 'false', and sometimes empty), so an
 * unquoted Boolean is the wrong type. A quoted 'false' is a real value that
 * setup actions and partial restores produce.
 */
export function cacheHitComparisonIsBroken(literal: ComparisonLiteral): boolean {
  return literal === "boolean-false";
}

/** Step and job outputs are strings, so an unquoted Boolean is the wrong type. */
export function stepOutputBooleanComparisonIsBroken(literal: ComparisonLiteral): boolean {
  return literal === "boolean-true" || literal === "boolean-false";
}
