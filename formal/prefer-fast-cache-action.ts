/** Optional Bun + Z3/WASM check for the prefer-fast-cache-action decision.
 * Model scope: Boolean per-job evidence (actions/cache usage that runs under
 * cache-mode, existing Fast Cache Action usage). YAML parsing, action refs and
 * cache-mode resolution are outside this model and covered by tests.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldPreferFastCacheAction,
  type FastCacheActionDecisionInput,
} from "../src/rules/shared/fast-cache-action-decision.ts";

const api = await init();
try {
  const context = new api.Context("fast_cache_action");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"fast_cache_action">, expected: "sat" | "unsat") {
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
    usesCacheAction: Bool.const("usesCacheAction"),
    cacheActionRunsUnderMode: Bool.const("cacheActionRunsUnderMode"),
    usesFastCacheAction: Bool.const("usesFastCacheAction"),
  };
  const decision = And(
    v.usesCacheAction,
    v.cacheActionRunsUnderMode,
    Not(v.usesFastCacheAction),
  );

  await check(decision, "sat");
  await check(And(decision, Not(v.usesCacheAction)), "unsat");
  await check(And(decision, Not(v.cacheActionRunsUnderMode)), "unsat");
  await check(And(decision, v.usesFastCacheAction), "unsat");
  await check(
    And(v.usesCacheAction, v.cacheActionRunsUnderMode, Not(v.usesFastCacheAction), Not(decision)),
    "unsat",
  );

  const ignoresExisting = And(v.usesCacheAction, v.cacheActionRunsUnderMode);
  await check(And(ignoresExisting, v.usesFastCacheAction), "sat");
  const ignoresMode = And(v.usesCacheAction, Not(v.usesFastCacheAction));
  await check(And(ignoresMode, Not(v.cacheActionRunsUnderMode)), "sat");

  let compared = 0;
  for (let bits = 0; bits < 8; bits += 1) {
    const input: FastCacheActionDecisionInput = {
      usesCacheAction: Boolean(bits & 1),
      cacheActionRunsUnderMode: Boolean(bits & 2),
      usesFastCacheAction: Boolean(bits & 4),
    };
    const expected = shouldPreferFastCacheAction(input);

    solver.reset();
    solver.add(v.usesCacheAction.eq(input.usesCacheAction));
    solver.add(v.cacheActionRunsUnderMode.eq(input.cacheActionRunsUnderMode));
    solver.add(v.usesFastCacheAction.eq(input.usesFastCacheAction));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 fast-cache-action decision properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
