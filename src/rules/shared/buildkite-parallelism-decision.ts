type BuildkiteParallelismSeverity = "warning" | "suggestion" | "none";

export interface BuildkiteParallelismInput {
  parallel: boolean;
  splitSignal: boolean;
  opaqueCommand: boolean;
}

/**
 * Pure severity decision for buildkite-parallelism-without-test-splitting.
 * Kept separate so the Boolean contract can be compared with a Z3 model.
 */
export function buildkiteParallelismSeverity(
  input: BuildkiteParallelismInput,
): BuildkiteParallelismSeverity {
  if (!input.parallel || input.splitSignal) {
    return "none";
  }
  return input.opaqueCommand ? "suggestion" : "warning";
}
