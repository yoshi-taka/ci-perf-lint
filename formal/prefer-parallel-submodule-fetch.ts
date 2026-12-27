/** Optional Bun + Z3/WASM check for the prefer-parallel-submodule-fetch decision.
 * Model scope: Boolean per-job gates. .gitmodules counting, runner resolution,
 * workflow parsing and git-config parsing are outside this model and covered by
 * ordinary tests.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldRecommendParallelSubmoduleFetch,
  type ParallelSubmoduleFetchDecisionInput,
} from "../src/rules/shared/parallel-submodule-fetch-decision.ts";

const api = await init();
try {
  const context = new api.Context("parallel_submodule_fetch");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"parallel_submodule_fetch">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(actual, expected, `Expected ${expected}; got ${actual}: ${formula.sexpr()}`);
  }

  const v = {
    multipleSubmodules: Bool.const("multipleSubmodules"),
    jobEnabled: Bool.const("jobEnabled"),
    supportedHostedRunner: Bool.const("supportedHostedRunner"),
    checkoutFetchesSubmodules: Bool.const("checkoutFetchesSubmodules"),
    parallelFetchConfigured: Bool.const("parallelFetchConfigured"),
  };
  const decision = And(
    v.multipleSubmodules,
    v.jobEnabled,
    v.supportedHostedRunner,
    v.checkoutFetchesSubmodules,
    Not(v.parallelFetchConfigured),
  );

  await check(decision, "sat");
  await check(And(decision, Not(v.multipleSubmodules)), "unsat");
  await check(And(decision, Not(v.jobEnabled)), "unsat");
  await check(And(decision, Not(v.supportedHostedRunner)), "unsat");
  await check(And(decision, Not(v.checkoutFetchesSubmodules)), "unsat");
  await check(And(decision, v.parallelFetchConfigured), "unsat");

  const ignoresMultipleSubmodules = And(
    v.jobEnabled,
    v.supportedHostedRunner,
    v.checkoutFetchesSubmodules,
    Not(v.parallelFetchConfigured),
  );
  await check(And(ignoresMultipleSubmodules, Not(v.multipleSubmodules)), "sat");
  const ignoresConfigured = And(
    v.multipleSubmodules,
    v.jobEnabled,
    v.supportedHostedRunner,
    v.checkoutFetchesSubmodules,
  );
  await check(And(ignoresConfigured, v.parallelFetchConfigured), "sat");

  let compared = 0;
  for (let bits = 0; bits < 32; bits += 1) {
    const input: ParallelSubmoduleFetchDecisionInput = {
      multipleSubmodules: Boolean(bits & 1),
      jobEnabled: Boolean(bits & 2),
      supportedHostedRunner: Boolean(bits & 4),
      checkoutFetchesSubmodules: Boolean(bits & 8),
      parallelFetchConfigured: Boolean(bits & 16),
    };
    const expected = shouldRecommendParallelSubmoduleFetch(input);
    solver.reset();
    solver.add(v.multipleSubmodules.eq(input.multipleSubmodules));
    solver.add(v.jobEnabled.eq(input.jobEnabled));
    solver.add(v.supportedHostedRunner.eq(input.supportedHostedRunner));
    solver.add(v.checkoutFetchesSubmodules.eq(input.checkoutFetchesSubmodules));
    solver.add(v.parallelFetchConfigured.eq(input.parallelFetchConfigured));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 parallel-submodule-fetch decision properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
