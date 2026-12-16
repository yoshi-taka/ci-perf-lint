export interface MatrixArtifactDecisionInput {
  hasMatrix: boolean;
  mayHaveMultipleLegs: boolean;
  uploadsArtifact: boolean;
  nameIsStatic: boolean;
  gatedByMatrix: boolean;
}

/**
 * Pure step-level decision for matrix-artifact-name-collision. Kept separate so
 * the Boolean contract can be compared with a Z3 model.
 */
export function shouldFlagMatrixArtifactName(input: MatrixArtifactDecisionInput): boolean {
  return (
    input.hasMatrix &&
    input.mayHaveMultipleLegs &&
    input.uploadsArtifact &&
    input.nameIsStatic &&
    !input.gatedByMatrix
  );
}

interface MatrixConstraint {
  axis: string;
  operator: "==" | "!=";
  value: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scalarText(value: unknown): string | undefined {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value).toLowerCase()
    : undefined;
}

/**
 * Only simple, conjunctioned comparisons are understood. A disjunction, a
 * negation, a bare `matrix.*` reference or an unquoted operand leaves the
 * remaining leg set unknown, so the caller must not treat it as a gate.
 */
function parseMatrixConstraints(condition: string): MatrixConstraint[] | undefined {
  const text = condition.replace(/^\s*\$\{\{/, "").replace(/\}\}\s*$/, "");
  const references = [...text.matchAll(/\bmatrix\.([A-Za-z_][\w-]*)/gi)];
  if (references.length === 0) {
    return [];
  }
  if (text.includes("||") || /(?:^|[^=!<>])!(?!=)/.test(text)) {
    return undefined;
  }
  const pattern =
    /\bmatrix\.([A-Za-z_][\w-]*)\s*(==|!=)\s*(?:'([^']*)'|"([^"]*)"|(\d+(?:\.\d+)?|true|false)(?![A-Za-z0-9_.-]))/gi;
  const constraints: MatrixConstraint[] = [];
  for (const match of text.matchAll(pattern)) {
    constraints.push({
      axis: match[1]!.toLowerCase(),
      operator: match[2] as "==" | "!=",
      value: (match[3] ?? match[4] ?? match[5] ?? "").toLowerCase(),
    });
  }
  // Every matrix reference must be one of the understood comparisons.
  return constraints.length === references.length ? constraints : undefined;
}

/**
 * Whether the given conditions provably leave exactly one matrix leg. Any
 * unexpandable axis, include entry or condition expression returns false, so
 * the rule keeps warning instead of assuming a gate.
 */
export function matrixConditionNarrowsToOneLeg(
  matrix: unknown,
  conditions: readonly (string | undefined)[],
): boolean {
  if (!isRecord(matrix)) {
    return false;
  }
  const axes = new Map<string, string[]>();
  for (const [name, values] of Object.entries(matrix)) {
    if (name === "include" || name === "exclude") {
      continue;
    }
    if (!Array.isArray(values)) {
      return false;
    }
    const texts = values.map(scalarText);
    if (texts.length === 0 || texts.some((value) => value === undefined)) {
      return false;
    }
    axes.set(name.toLowerCase(), texts as string[]);
  }
  if (axes.size === 0) {
    return false;
  }
  // include can add legs, so it cannot be ignored when proving a single leg.
  if (
    matrix.include !== undefined &&
    (!Array.isArray(matrix.include) || matrix.include.length > 0)
  ) {
    return false;
  }

  const allowed = new Map<string, Set<string>>(
    [...axes].map(([name, values]) => [name, new Set(values)]),
  );
  let sawMatrixCondition = false;
  for (const condition of conditions) {
    if (!condition || !/\bmatrix\./i.test(condition)) {
      continue;
    }
    const constraints = parseMatrixConstraints(condition);
    if (!constraints) {
      return false;
    }
    sawMatrixCondition = true;
    for (const constraint of constraints) {
      const current = allowed.get(constraint.axis);
      if (!current) {
        return false;
      }
      allowed.set(
        constraint.axis,
        new Set(
          [...current].filter((value) =>
            constraint.operator === "==" ? value === constraint.value : value !== constraint.value,
          ),
        ),
      );
    }
  }
  if (!sawMatrixCondition) {
    return false;
  }
  let legs = 1;
  for (const values of allowed.values()) {
    legs *= values.size;
    if (legs !== 1) {
      return false;
    }
  }
  return legs === 1;
}
