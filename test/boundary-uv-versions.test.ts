import { describe, expect, test } from "bun:test";
import {
  extractPinnedUvInstallSpec,
  uvVersionSpecIsBelowModern,
} from "../src/rules/shared/uv-versions.ts";

describe("uv version helpers", () => {
  test.each(["uv-dynamic-versioning==0.8.0", "uv-build==0.5.0"])(
    "does not treat %s as a uv pin",
    (requirement) => {
      expect(extractPinnedUvInstallSpec(`pip install ${requirement}`)).toBeUndefined();
    },
  );

  test("keeps a real uv pin", () => {
    expect(extractPinnedUvInstallSpec("pip install uv==0.11.0")).toBe("==0.11.0");
  });

  test.each([
    ["<0.12", true],
    ["<0.12.0", true],
    ["<0.12.5", false],
    ["<=0.12.4", false],
    ["<0.11.2", true],
  ] as const)("upper bound %s -> %p", (spec, expected) => {
    expect(uvVersionSpecIsBelowModern(spec)).toBe(expected);
  });
});
