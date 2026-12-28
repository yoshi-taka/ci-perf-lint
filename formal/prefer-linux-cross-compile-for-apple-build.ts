/** Optional Bun + Z3/WASM check for the prefer-linux-cross-compile-for-apple-build decision.
 * Model scope: Boolean per-job evidence gates. Command parsing, runner resolution
 * and toolchain behavior are outside this model and covered by ordinary tests.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldFlagAppleCrossCompileOnMacos,
  type AppleCrossCompileDecisionInput,
} from "../src/rules/shared/apple-cross-compile-decision.ts";

const api = await init();
try {
  const context = new api.Context("apple_cross_compile");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"apple_cross_compile">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(
      actual,
      expected,
      `Expected ${expected}; got ${actual}: ${formula.sexpr()}`,
    );
  }

  const v = {
    hostedMacos: Bool.const("hostedMacos"),
    buildOnly: Bool.const("buildOnly"),
    explicitAppleCrossTarget: Bool.const("explicitAppleCrossTarget"),
    noMacSpecificWork: Bool.const("noMacSpecificWork"),
    noOpaqueExecution: Bool.const("noOpaqueExecution"),
  };
  const decision = And(
    v.hostedMacos,
    v.buildOnly,
    v.explicitAppleCrossTarget,
    v.noMacSpecificWork,
    v.noOpaqueExecution,
  );

  await check(decision, "sat");
  for (const key of Object.keys(v) as (keyof typeof v)[]) {
    await check(And(decision, Not(v[key])), "unsat");
  }
  await check(
    And(
      v.hostedMacos,
      v.buildOnly,
      v.explicitAppleCrossTarget,
      v.noMacSpecificWork,
      v.noOpaqueExecution,
      Not(decision),
    ),
    "unsat",
  );

  const ignoresOpaque = And(
    v.hostedMacos,
    v.buildOnly,
    v.explicitAppleCrossTarget,
    v.noMacSpecificWork,
  );
  await check(And(ignoresOpaque, Not(v.noOpaqueExecution)), "sat");
  const ignoresHost = And(
    v.buildOnly,
    v.explicitAppleCrossTarget,
    v.noMacSpecificWork,
    v.noOpaqueExecution,
  );
  await check(And(ignoresHost, Not(v.hostedMacos)), "sat");

  let compared = 0;
  for (let bits = 0; bits < 32; bits += 1) {
    const input: AppleCrossCompileDecisionInput = {
      hostedMacos: Boolean(bits & 1),
      buildOnly: Boolean(bits & 2),
      explicitAppleCrossTarget: Boolean(bits & 4),
      noMacSpecificWork: Boolean(bits & 8),
      noOpaqueExecution: Boolean(bits & 16),
    };
    const expected = shouldFlagAppleCrossCompileOnMacos(input);

    solver.reset();
    for (const key of Object.keys(v) as (keyof typeof v)[]) {
      solver.add(v[key].eq(input[key]));
    }
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 apple cross-compile decision properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
