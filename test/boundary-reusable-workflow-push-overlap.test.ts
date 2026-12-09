import { expect, test } from "bun:test";
import { stringify } from "yaml";
import { parseWorkflow } from "../src/workflow.ts";
import { findReusableWorkflowPushOverlap } from "../src/rules/shared/reusable-workflow-push-overlap.ts";

const branches = ["dev", "feature-x", "main", "release-1"];
const all = (1 << branches.length) - 1;
const unrestricted = all + 1;
const absent = -1;

function document(mode: number, reverse = false) {
  const selected = branches.filter((_, index) => mode & (1 << index));
  if (reverse) {
    selected.reverse();
  }
  const on =
    mode === absent
      ? { workflow_call: null }
      : mode === unrestricted
        ? { push: null }
        : { push: { branches: selected } };
  return parseWorkflow("/repo/.github/workflows/ci.yml", "/repo", stringify({ on, jobs: {} }));
}

test("overlap witnesses agree with independent finite sets for every branch subset", () => {
  // Four concrete branch names, all 16 subsets, plus no-push and unrestricted.
  const modes = [absent, ...Array.from({ length: all + 1 }, (_, index) => index), unrestricted];
  const docs = new Map(modes.map((mode) => [mode, document(mode)]));
  const reversed = new Map(modes.map((mode) => [mode, document(mode, true)]));
  for (const left of modes) {
    for (const right of modes) {
      const leftSet = new Set(
        left === absent
          ? []
          : left === unrestricted
            ? branches
            : branches.filter((_, index) => left & (1 << index)),
      );
      const rightSet = new Set(
        right === absent
          ? []
          : right === unrestricted
            ? branches
            : branches.filter((_, index) => right & (1 << index)),
      );
      const common = [...leftSet].filter((branch) => rightSet.has(branch)).sort();
      const expected = left === unrestricted && right === unrestricted ? "*" : common[0];
      const actual = findReusableWorkflowPushOverlap(docs.get(left)!, docs.get(right)!);
      expect(actual).toBe(expected);
      expect(findReusableWorkflowPushOverlap(reversed.get(left)!, reversed.get(right)!)).toBe(
        actual,
      );
      expect(findReusableWorkflowPushOverlap(docs.get(right)!, docs.get(left)!)).toBe(actual);
      if (actual !== undefined && actual !== "*") {
        expect(leftSet.has(actual)).toBe(true);
        expect(rightSet.has(actual)).toBe(true);
      }
    }
  }
});
