const locationPattern = /^(.+):(\d+):(\d+)$/;

interface LocationSummary {
  /** Distinct `package.json` paths among the locations. */
  packageCount: number;
  /** Locations that are not `package.json` paths (workflow/source files). */
  otherLocationCount: number;
}

/** Summarize aggregated finding locations by manifest vs other paths. */
export function summarizeLocations(locations: readonly string[]): LocationSummary {
  const packages = new Set<string>();
  let otherLocationCount = 0;
  for (const location of locations) {
    const filePath = locationPattern.exec(location)?.[1] ?? location;
    if (/(?:^|\/)package\.json$/.test(filePath)) {
      packages.add(filePath);
    } else {
      otherLocationCount++;
    }
  }
  return { packageCount: packages.size, otherLocationCount };
}
