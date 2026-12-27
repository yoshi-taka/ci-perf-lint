/** Optional Bun + Z3/WASM check for container package usage abstention.
 * Model scope: Boolean usage and build-context evidence after command parsing.
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";
import {
  shouldFlagUnusedInstalledPackage,
  type PackageUsageEvidence,
} from "../src/rules/shared/container-package-usage.ts";

const api = await init();
try {
  const context = new api.Context("containerPackageUsage");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: ReturnType<typeof And>, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(
      actual,
      expected,
      `Expected ${expected}; got ${actual}${actual === "unknown" ? ` (${solver.reasonUnknown()})` : ""}: ${formula.sexpr()}`,
    );
  }

  const v = {
    directUse: Bool.const("directUse"),
    packageBuildRelated: Bool.const("packageBuildRelated"),
    buildActivity: Bool.const("buildActivity"),
    opaqueBuildActivity: Bool.const("opaqueBuildActivity"),
  };
  const decision = And(
    Not(v.directUse),
    Not(v.opaqueBuildActivity),
    Not(And(v.packageBuildRelated, v.buildActivity)),
  );

  // Positive witness: no use evidence and no build context still reports.
  await check(decision, "sat");
  await check(And(decision, v.directUse), "unsat");
  await check(And(decision, v.opaqueBuildActivity), "unsat");
  await check(And(decision, v.packageBuildRelated, v.buildActivity), "unsat");

  // Broken control 1: ignoring direct use reports used packages.
  const ignoresDirectUse = And(
    Not(v.opaqueBuildActivity),
    Not(And(v.packageBuildRelated, v.buildActivity)),
  );
  await check(And(ignoresDirectUse, v.directUse), "sat");

  // Broken control 2: ignoring opaque build activity reports consumed tools.
  const ignoresOpaqueBuild = And(
    Not(v.directUse),
    Not(And(v.packageBuildRelated, v.buildActivity)),
  );
  await check(And(ignoresOpaqueBuild, v.opaqueBuildActivity), "sat");

  // Broken control 3: ignoring build-related abstention reports dev packages.
  const ignoresBuildRelated = And(Not(v.directUse), Not(v.opaqueBuildActivity));
  await check(And(ignoresBuildRelated, v.packageBuildRelated, v.buildActivity), "sat");

  let compared = 0;
  for (let bits = 0; bits < 16; bits += 1) {
    const input: PackageUsageEvidence = {
      directUse: Boolean(bits & 1),
      packageBuildRelated: Boolean(bits & 2),
      buildActivity: Boolean(bits & 4),
      opaqueBuildActivity: Boolean(bits & 8),
    };
    const expected = shouldFlagUnusedInstalledPackage(input);

    solver.reset();
    solver.add(v.directUse.eq(input.directUse));
    solver.add(v.packageBuildRelated.eq(input.packageBuildRelated));
    solver.add(v.buildActivity.eq(input.buildActivity));
    solver.add(v.opaqueBuildActivity.eq(input.opaqueBuildActivity));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 container package usage properties + 3 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
