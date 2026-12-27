import {
  createLockfileVersionReaderFromSnapshot,
  parseLockfileSnapshot,
} from "../src/root-lockfile-versions.ts";

/** Preserve root-format regression assertions against the shared reader API. */
export function readRootLockfileVersions(
  text: string,
  fileName: string,
  manifest: Record<string, unknown>,
): Map<string, string> {
  return createLockfileVersionReaderFromSnapshot(
    fileName,
    parseLockfileSnapshot(text, fileName),
  )(manifest);
}
