import { createLockfileVersionReader } from "../src/root-lockfile-versions.ts";

/** Preserve root-format regression assertions against the shared reader API. */
export function readRootLockfileVersions(
  text: string,
  fileName: string,
  manifest: Record<string, unknown>,
): Map<string, string> {
  return createLockfileVersionReader(text, fileName)(manifest);
}
