import { describe, expect, test } from "bun:test";
import {
  runsOnStickyCacheIssues,
  shouldFlagRunsOnLabel,
  shouldFlagRunsOnMatrixLabel,
} from "../src/rules/shared/runs-on-decisions.ts";

function matrixInputs() {
  return Array.from({ length: 8 }, (_, bits) => ({
    matrix: Boolean(bits & 1),
    multipleEntries: Boolean(bits & 2),
    hasMatrixReference: Boolean(bits & 4),
  }));
}

function stickyInputs() {
  return Array.from({ length: 16 }, (_, bits) => ({
    stickyCache: Boolean(bits & 1),
    stickyDisk: Boolean(bits & 2),
    customRunner: Boolean(bits & 4),
    container: Boolean(bits & 8),
  }));
}

function labelInputs() {
  return Array.from({ length: 8 }, (_, bits) => ({
    unknownLabels: Boolean(bits & 1),
    repeatedLabels: Boolean(bits & 2),
    poolAndFleet: Boolean(bits & 4),
  }));
}

describe("RunsOn decisions", () => {
  test("matrix flag matches an independent predicate on every input", () => {
    let witnesses = 0;
    for (const input of matrixInputs()) {
      const flagged = shouldFlagRunsOnMatrixLabel(input);
      expect(flagged).toBe(input.matrix && input.multipleEntries && !input.hasMatrixReference);
      if (flagged) {
        witnesses += 1;
      }
    }
    expect(witnesses).toBe(1);
  });

  test("sticky cache issues match independent predicates on every input", () => {
    let diskWitnesses = 0;
    let containerWitnesses = 0;
    for (const input of stickyInputs()) {
      const issues = runsOnStickyCacheIssues(input);
      expect(issues.missingDisk).toBe(
        input.stickyCache && !input.stickyDisk && !input.customRunner,
      );
      expect(issues.container).toBe(input.stickyCache && input.container);
      if (issues.missingDisk) {
        diskWitnesses += 1;
      }
      if (issues.container) {
        containerWitnesses += 1;
      }
    }
    expect(diskWitnesses).toBe(2);
    expect(containerWitnesses).toBe(4);
  });

  test("invalid-label flag matches an independent predicate on every input", () => {
    let witnesses = 0;
    for (const input of labelInputs()) {
      const flagged = shouldFlagRunsOnLabel(input);
      expect(flagged).toBe(input.unknownLabels || input.repeatedLabels || input.poolAndFleet);
      if (flagged) {
        witnesses += 1;
      }
    }
    expect(witnesses).toBe(7);
  });
});
