/**
 * Statically expand a GitHub Actions `strategy.matrix` into its combinations.
 *
 * Axes form the cartesian product, `exclude` entries remove matching base
 * combinations, and `include` entries are merged into every base combination
 * they do not overwrite (a conflicting entry becomes its own combination).
 * Returns undefined when the matrix is not a plain mapping, for example when it
 * is a `${{ fromJSON(...) }}` expression.
 */
export function expandMatrixCombinations(matrix: unknown): Record<string, unknown>[] | undefined {
  if (!matrix || typeof matrix !== "object" || Array.isArray(matrix)) {
    return undefined;
  }
  const record = matrix as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => key !== "include" && key !== "exclude");
  const arrays = keys.map((key) => (Array.isArray(record[key]) ? record[key] : [record[key]]));
  let combos: Record<string, unknown>[] = [{}];
  for (let index = 0; index < keys.length; index++) {
    const next: Record<string, unknown>[] = [];
    for (const combo of combos) {
      for (const value of arrays[index]!) {
        next.push({ ...combo, [keys[index]!]: value });
      }
    }
    combos = next;
  }
  const excludes = Array.isArray(record.exclude) ? record.exclude : [];
  const bases = (keys.length === 0 ? [] : combos).filter(
    (combo) =>
      !excludes.some(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          Object.keys(entry).every((key) => combo[key] === (entry as Record<string, unknown>)[key]),
      ),
  );
  const includes = Array.isArray(record.include) ? record.include : [];
  const expanded = bases.map((base) => ({ ...base }));
  const standalone: Record<string, unknown>[] = [];
  for (const entry of includes) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const inc = entry as Record<string, unknown>;
    // GitHub adds an include entry to every base combination it does not
    // overwrite. A conflicting entry becomes its own standalone combination.
    let matched = false;
    for (let index = 0; index < bases.length; index++) {
      const base = bases[index]!;
      if (Object.keys(inc).every((key) => !(key in base) || base[key] === inc[key])) {
        // Match against original axis values, but retain earlier additions.
        // Include-only values may be overwritten by later include entries.
        Object.assign(expanded[index]!, inc);
        matched = true;
      }
    }
    if (!matched) {
      standalone.push({ ...inc });
    }
  }
  return [...expanded, ...standalone];
}

/**
 * Whether a matrix has axes or lists whose shape cannot be known statically,
 * so any leg count derived from `expandMatrixCombinations` would be a guess.
 * Object-valued axis entries still have a known count; expression strings do not.
 */
export function matrixExpansionIsUnresolved(matrix: unknown): boolean {
  if (!matrix || typeof matrix !== "object" || Array.isArray(matrix)) {
    return true;
  }
  const record = matrix as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (key === "include" || key === "exclude") {
      if (value === undefined) {
        continue;
      }
      if (!Array.isArray(value)) {
        return true;
      }
      if (value.some((entry) => typeof entry === "string" && entry.includes("${{"))) {
        return true;
      }
      continue;
    }
    if (!Array.isArray(value)) {
      return true;
    }
    if (value.some((entry) => typeof entry === "string" && entry.includes("${{"))) {
      return true;
    }
  }
  return false;
}
