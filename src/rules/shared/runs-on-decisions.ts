/**
 * Boolean decisions behind the RunsOn workflow rules. The Z3 model in
 * `docs/internal/runs-on-rule-z3.smt2` mirrors these formulas, and the rule
 * tests connect them to the analyzer.
 */
interface RunsOnMatrixDecisionInput {
  readonly matrix: boolean;
  readonly multipleEntries: boolean;
  readonly hasMatrixReference: boolean;
}

export function shouldFlagRunsOnMatrixLabel(input: RunsOnMatrixDecisionInput): boolean {
  return input.matrix && input.multipleEntries && !input.hasMatrixReference;
}

interface RunsOnStickyCacheDecisionInput {
  readonly stickyCache: boolean;
  readonly stickyDisk: boolean;
  readonly customRunner: boolean;
  readonly container: boolean;
}

interface RunsOnStickyCacheIssues {
  readonly missingDisk: boolean;
  readonly container: boolean;
}

export function runsOnStickyCacheIssues(
  input: RunsOnStickyCacheDecisionInput,
): RunsOnStickyCacheIssues {
  return {
    missingDisk: input.stickyCache && !input.stickyDisk && !input.customRunner,
    container: input.stickyCache && input.container,
  };
}

interface RunsOnLabelValidityInput {
  readonly unknownLabels: boolean;
  readonly repeatedLabels: boolean;
  readonly poolAndFleet: boolean;
}

export function shouldFlagRunsOnLabel(input: RunsOnLabelValidityInput): boolean {
  return input.unknownLabels || input.repeatedLabels || input.poolAndFleet;
}
