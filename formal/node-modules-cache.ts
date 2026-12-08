/** Optional Bun + Z3/WASM check for the node-modules-cache-with-npm-ci decision.
 * Model scope: Boolean per-job facts after YAML parsing (a node_modules restore,
 * an npm ci run, and a visible guard). Command parsing is not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldFlagNodeModulesCache,
  type NodeModulesCacheDecisionInput,
} from "../src/rules/shared/node-modules-cache-decision.ts";

const api = await init();
try {
  const context = new api.Context("nodeModulesCache");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"nodeModulesCache">, expected: "sat" | "unsat") {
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
    restoresNodeModules: Bool.const("restoresNodeModules"),
    runsNpmCi: Bool.const("runsNpmCi"),
    npmCiGuarded: Bool.const("npmCiGuarded"),
  };

  const decision = And(v.restoresNodeModules, v.runsNpmCi, Not(v.npmCiGuarded));

  // A positive witness keeps the properties from being vacuous.
  await check(decision, "sat");

  // Every accepted case restores node_modules, runs npm ci, and has no guard.
  await check(And(decision, Not(v.restoresNodeModules)), "unsat");
  await check(And(decision, Not(v.runsNpmCi)), "unsat");
  await check(And(decision, v.npmCiGuarded), "unsat");

  // The unguarded combination is always reported.
  await check(And(v.restoresNodeModules, v.runsNpmCi, Not(v.npmCiGuarded), Not(decision)), "unsat");

  // Broken model 1: dropping the guard exemption must be detectable.
  const ignoresGuard = And(v.restoresNodeModules, v.runsNpmCi);
  await check(And(ignoresGuard, v.npmCiGuarded), "sat");

  // Broken model 2: ignoring the node_modules restore must be detectable.
  const ignoresRestore = And(v.runsNpmCi, Not(v.npmCiGuarded));
  await check(And(ignoresRestore, Not(v.restoresNodeModules)), "sat");

  // Differential check: all 8 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 8; bits += 1) {
    const input: NodeModulesCacheDecisionInput = {
      restoresNodeModules: Boolean(bits & 1),
      runsNpmCi: Boolean(bits & 2),
      npmCiGuarded: Boolean(bits & 4),
    };
    const expected = shouldFlagNodeModulesCache(input);

    solver.reset();
    solver.add(v.restoresNodeModules.eq(input.restoresNodeModules));
    solver.add(v.runsNpmCi.eq(input.runsNpmCi));
    solver.add(v.npmCiGuarded.eq(input.npmCiGuarded));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 node_modules cache properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
