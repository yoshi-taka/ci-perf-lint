interface DockerGhaCacheEntry {
  scope: string;
  key: string;
  /** The entry names a backend identity parameter besides scope. */
  hasBackendIdentity: boolean;
}

const BACKEND_IDENTITY_PARAMETERS = ["repository", "url", "url_v2", "version"] as const;

function literal(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && !/[$`{}]/.test(value);
}

/**
 * Parse literal `type=gha` lines from a cache-from/cache-to value. The key
 * includes the backend namespace so entries with different repository or URL
 * settings do not match each other.
 */
export function ghaCacheEntries(value: unknown): DockerGhaCacheEntry[] {
  if (!literal(value)) {
    return [];
  }

  const entries: DockerGhaCacheEntry[] = [];
  for (const line of value.split(/\r?\n/)) {
    const parameters = new Map<string, string>();
    let valid = true;
    for (const item of line.split(",")) {
      const equal = item.indexOf("=");
      const name = item.slice(0, equal).trim();
      const text = item.slice(equal + 1).trim();
      if (equal < 1 || !text || parameters.has(name)) {
        valid = false;
        break;
      }
      parameters.set(name, text);
    }
    if (!valid || parameters.get("type") !== "gha") {
      continue;
    }
    const scope = parameters.get("scope") ?? "buildkit";
    entries.push({
      scope,
      key: JSON.stringify([
        scope,
        ...BACKEND_IDENTITY_PARAMETERS.map((name) => parameters.get(name) ?? ""),
      ]),
      hasBackendIdentity: BACKEND_IDENTITY_PARAMETERS.some((name) => parameters.has(name)),
    });
  }
  return entries;
}

export interface CacheExportImportInput {
  exported: boolean;
  imported: boolean;
}

/** An export that this workflow never imports only pays the upload cost. */
export function shouldFlagUnmatchedCacheExport(input: CacheExportImportInput): boolean {
  return input.exported && !input.imported;
}
