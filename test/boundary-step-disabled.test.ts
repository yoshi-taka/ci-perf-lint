import { describe, expect, test } from "bun:test";
import { stepConditionIsStaticallyDisabled } from "../src/rules/shared/step-disabled-decision.ts";

function disabled(condition: string | undefined, scalarIfFalse = false): boolean {
  return stepConditionIsStaticallyDisabled({ scalarIfFalse, condition });
}

describe("stepConditionIsStaticallyDisabled", () => {
  test.each([
    ["literal false", "false"],
    ["expression false", "${{ false }}"],
    ["cache-hit compared to a string false", "steps.cache.outputs.cache-hit == 'false'"],
    ["cache-hit compared to a Boolean false", "steps.cache.outputs.cache-hit == false"],
    [
      "cache-hit false conjunct",
      "steps.cache.outputs.cache-hit == 'false' && steps.x.outputs.y == 'true'",
    ],
  ])("treats %s as disabled", (_name, condition) => {
    expect(disabled(condition)).toBe(true);
  });

  test.each([
    ["no condition", undefined],
    ["a true condition", "steps.x.outputs.y == 'true'"],
    ["cache-hit not equal to false", "steps.cache.outputs.cache-hit != 'false'"],
    ["negated cache-hit comparison", "!steps.cache.outputs.cache-hit == 'false'"],
    [
      "cache-hit false in an or",
      "steps.cache.outputs.cache-hit == 'false' || steps.x.outputs.y == 'true'",
    ],
    ["a quoted literal", "steps.x.outputs.y == 'false'"],
  ])("does not treat %s as disabled", (_name, condition) => {
    expect(disabled(condition)).toBe(false);
  });

  test("honors a scalar if: false", () => {
    expect(disabled("steps.x.outputs.y == 'true'", true)).toBe(true);
  });
});
