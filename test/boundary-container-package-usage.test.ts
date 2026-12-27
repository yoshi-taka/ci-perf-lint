import { expect, test } from "bun:test";
import { shouldFlagUnusedInstalledPackage } from "../src/rules/shared/container-package-usage.ts";

test.each(
  Array.from({ length: 16 }, (_, bits) => {
    const evidence = {
      directUse: Boolean(bits & 1),
      packageBuildRelated: Boolean(bits & 2),
      buildActivity: Boolean(bits & 4),
      opaqueBuildActivity: Boolean(bits & 8),
    };
    const expected = !(
      evidence.directUse ||
      evidence.opaqueBuildActivity ||
      (evidence.packageBuildRelated && evidence.buildActivity)
    );
    return [evidence, expected] as const;
  }),
)("unused-package decision %j => %s", (evidence, expected) => {
  expect(shouldFlagUnusedInstalledPackage(evidence)).toBe(expected);
});
