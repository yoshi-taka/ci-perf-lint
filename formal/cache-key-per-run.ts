/** Optional Bun + Z3/WASM check for the cache-key-per-run-value severity decision.
 * Model scope: Boolean per-step facts after YAML parsing (dependency cache,
 * per-run key value, restore-keys). Path matching and key parsing are not proved.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  perRunCacheKeySeverity,
  type PerRunCacheKeyDecisionInput,
} from "../src/rules/shared/per-run-cache-key-decision.ts";

const api = await init();
try {
  const context = new api.Context("perRunCache");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"perRunCache">, expected: "sat" | "unsat") {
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
    dependencyCache: Bool.const("dependencyCache"),
    perRunKey: Bool.const("perRunKey"),
    hasRestoreKeys: Bool.const("hasRestoreKeys"),
  };

  const finding = And(v.dependencyCache, v.perRunKey);
  const warning = And(finding, Not(v.hasRestoreKeys));

  // Positive witnesses for both severities keep the properties non-vacuous.
  await check(warning, "sat");
  await check(And(finding, v.hasRestoreKeys), "sat");

  // A warning is a finding without a fallback.
  await check(And(warning, Not(finding)), "unsat");
  await check(And(warning, v.hasRestoreKeys), "unsat");

  // The unguarded finding is always a warning; a fallback finding never is.
  await check(And(finding, Not(v.hasRestoreKeys), Not(warning)), "unsat");
  await check(And(finding, v.hasRestoreKeys, warning), "unsat");

  // Broken model 1: dropping the restore-keys downgrade must be detectable.
  const ignoresRestoreKeys = finding;
  await check(And(ignoresRestoreKeys, v.hasRestoreKeys, Not(warning)), "sat");

  // Broken model 2: ignoring the dependency path restriction must be detectable.
  const ignoresDependency = v.perRunKey;
  await check(And(ignoresDependency, Not(v.dependencyCache)), "sat");

  // Differential check: all 8 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 8; bits += 1) {
    const input: PerRunCacheKeyDecisionInput = {
      dependencyCache: Boolean(bits & 1),
      perRunKey: Boolean(bits & 2),
      hasRestoreKeys: Boolean(bits & 4),
    };
    const expected = perRunCacheKeySeverity(input);

    solver.reset();
    solver.add(v.dependencyCache.eq(input.dependencyCache));
    solver.add(v.perRunKey.eq(input.perRunKey));
    solver.add(v.hasRestoreKeys.eq(input.hasRestoreKeys));
    solver.add(finding.eq(expected !== "none"));
    solver.add(warning.eq(expected === "warning"));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 per-run cache key properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
