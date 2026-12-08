const alwaysFalseCacheHitComparison =
  /\b(?:steps\.[A-Za-z_][\w-]*|needs\.[A-Za-z_][\w-]*)\.outputs\.cache-hit\s*==\s*(?:'false'|"false"|false\b)/i;

interface StepConditionInput {
  scalarIfFalse: boolean;
  condition: string | undefined;
}

function normalizeCondition(text: string): string {
  return text
    .trim()
    .replace(/^\$\{\{/, "")
    .replace(/\}\}$/, "")
    .trim();
}

/**
 * A step cannot run when its `if` is the literal false, or when the whole
 * condition is a comparison that is provably false: `cache-hit == 'false'`
 * with no `||` and no preceding `!`.
 */
export function stepConditionIsStaticallyDisabled(input: StepConditionInput): boolean {
  if (input.scalarIfFalse) {
    return true;
  }
  if (input.condition === undefined) {
    return false;
  }

  const condition = normalizeCondition(input.condition);
  if (condition === "false") {
    return true;
  }

  const match = alwaysFalseCacheHitComparison.exec(condition);
  if (!match || condition.includes("||")) {
    return false;
  }
  return !condition.slice(0, match.index).trimEnd().endsWith("!");
}
