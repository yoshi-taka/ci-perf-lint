/** Optional Bun + Z3/WASM check for the prefer-parallel-checkout-for-large-checkout decision.
 * Model scope: Boolean per-job gates. File counting, runner resolution and
 * git-config parsing are outside this model and covered by ordinary tests.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldRecommendParallelCheckout,
  type ParallelCheckoutDecisionInput,
} from "../src/rules/shared/parallel-checkout-decision.ts";

const api = await init();
try {
  const context = new api.Context("parallel_checkout");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"parallel_checkout">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(actual, expected, `Expected ${expected}; got ${actual}: ${formula.sexpr()}`);
  }

  const v = {
    largeCheckout: Bool.const("largeCheckout"),
    hostedLinuxOrMacos: Bool.const("hostedLinuxOrMacos"),
    hasCheckout: Bool.const("hasCheckout"),
    parallelCheckoutConfigured: Bool.const("parallelCheckoutConfigured"),
    sparseCheckoutConfigured: Bool.const("sparseCheckoutConfigured"),
  };
  const decision = And(
    v.largeCheckout,
    v.hostedLinuxOrMacos,
    v.hasCheckout,
    Not(v.parallelCheckoutConfigured),
    Not(v.sparseCheckoutConfigured),
  );

  await check(decision, "sat");
  await check(And(decision, Not(v.largeCheckout)), "unsat");
  await check(And(decision, Not(v.hostedLinuxOrMacos)), "unsat");
  await check(And(decision, Not(v.hasCheckout)), "unsat");
  await check(And(decision, v.parallelCheckoutConfigured), "unsat");
  await check(And(decision, v.sparseCheckoutConfigured), "unsat");

  const ignoresConfigured = And(v.largeCheckout, v.hostedLinuxOrMacos, v.hasCheckout, Not(v.sparseCheckoutConfigured));
  await check(And(ignoresConfigured, v.parallelCheckoutConfigured), "sat");
  const ignoresSparse = And(v.largeCheckout, v.hostedLinuxOrMacos, v.hasCheckout, Not(v.parallelCheckoutConfigured));
  await check(And(ignoresSparse, v.sparseCheckoutConfigured), "sat");

  let compared = 0;
  for (let bits = 0; bits < 32; bits += 1) {
    const input: ParallelCheckoutDecisionInput = {
      largeCheckout: Boolean(bits & 1),
      hostedLinuxOrMacos: Boolean(bits & 2),
      hasCheckout: Boolean(bits & 4),
      parallelCheckoutConfigured: Boolean(bits & 8),
      sparseCheckoutConfigured: Boolean(bits & 16),
    };
    const expected = shouldRecommendParallelCheckout(input);
    solver.reset();
    solver.add(v.largeCheckout.eq(input.largeCheckout));
    solver.add(v.hostedLinuxOrMacos.eq(input.hostedLinuxOrMacos));
    solver.add(v.hasCheckout.eq(input.hasCheckout));
    solver.add(v.parallelCheckoutConfigured.eq(input.parallelCheckoutConfigured));
    solver.add(v.sparseCheckoutConfigured.eq(input.sparseCheckoutConfigured));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 parallel-checkout decision properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
