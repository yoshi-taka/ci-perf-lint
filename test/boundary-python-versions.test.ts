import { describe, expect, test } from "bun:test";
import { requiresPythonConstrainsBelow311 } from "../src/rules/shared/python-versions.ts";

describe("requiresPythonConstrainsBelow311", () => {
  test.each([
    ["~=3.10.2", true],
    ["~=3.9.1", true],
    ["~=3.10", false],
    ["~=3.11", false],
    [">=3.9,<3.11", true],
    [">=3.9", false],
  ] as const)("%s -> %p", (spec, expected) => {
    expect(requiresPythonConstrainsBelow311(spec)).toBe(expected);
  });
});
