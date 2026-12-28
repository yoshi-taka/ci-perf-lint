/** Optional Bun + Z3/WASM check for the cache-key-missing-runner-os decision.
 * Model scope: Boolean inputs after YAML parsing (multi-OS job, cache allowed,
 * OS gate, key OS discriminator, step-output indirection, resolved producer).
 * Matrix expansion, condition evaluation, and key parsing are not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldFlagCacheKey,
  type CacheKeyDecisionInput,
  type OutputKeyResolution,
} from "../src/rules/shared/cache-key-decision.ts";

const api = await init();
try {
  const context = new api.Context("cacheKey");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Or = context.Or.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"cacheKey">, expected: "sat" | "unsat") {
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
    multiOs: Bool.const("multiOs"),
    cacheAllowed: Bool.const("cacheAllowed"),
    gated: Bool.const("gated"),
    osDiscriminating: Bool.const("osDiscriminating"),
    hasStepOutputReference: Bool.const("hasStepOutputReference"),
    resolutionMissing: Bool.const("resolutionMissing"),
  };

  const decision = And(
    v.multiOs,
    v.cacheAllowed,
    Not(v.gated),
    Not(v.osDiscriminating),
    Or(Not(v.hasStepOutputReference), v.resolutionMissing),
  );

  // A positive witness keeps the properties from being vacuous.
  await check(decision, "sat");

  // Every accepted key is a multi-OS, cache-enabled, ungated, non-OS key.
  await check(And(decision, Not(And(v.multiOs, v.cacheAllowed))), "unsat");
  await check(And(decision, v.gated), "unsat");
  await check(And(decision, v.osDiscriminating), "unsat");

  // A plainly shared key is always reported.
  await check(
    And(
      v.multiOs,
      v.cacheAllowed,
      Not(v.gated),
      Not(v.osDiscriminating),
      Not(v.hasStepOutputReference),
      Not(decision),
    ),
    "unsat",
  );

  // An unresolved or OS-aware step-output key abstains.
  await check(
    And(v.hasStepOutputReference, Not(v.resolutionMissing), decision),
    "unsat",
  );

  // Broken model 1: dropping the OS gate must be detectable.
  const ignoresGate = And(
    v.multiOs,
    v.cacheAllowed,
    Not(v.osDiscriminating),
    Or(Not(v.hasStepOutputReference), v.resolutionMissing),
  );
  await check(And(ignoresGate, v.gated), "sat");

  // Broken model 2: ignoring step-output resolution must be detectable.
  const ignoresResolution = And(
    v.multiOs,
    v.cacheAllowed,
    Not(v.gated),
    Not(v.osDiscriminating),
  );
  await check(And(ignoresResolution, v.hasStepOutputReference, Not(v.resolutionMissing)), "sat");

  // Differential check: all Boolean inputs x the three resolution states.
  const resolutions: OutputKeyResolution[] = [
    "os-discriminating",
    "missing-os",
    "unknown",
  ];
  let compared = 0;
  for (let bits = 0; bits < 32; bits += 1) {
    const bools = {
      multiOs: Boolean(bits & 1),
      cacheAllowed: Boolean(bits & 2),
      gated: Boolean(bits & 4),
      osDiscriminating: Boolean(bits & 8),
      hasStepOutputReference: Boolean(bits & 16),
    };
    for (const outputResolution of resolutions) {
      const input: CacheKeyDecisionInput = { ...bools, outputResolution };
      const expected = shouldFlagCacheKey(input);
      const resolutionMissing = outputResolution === "missing-os";

      solver.reset();
      solver.add(v.multiOs.eq(bools.multiOs));
      solver.add(v.cacheAllowed.eq(bools.cacheAllowed));
      solver.add(v.gated.eq(bools.gated));
      solver.add(v.osDiscriminating.eq(bools.osDiscriminating));
      solver.add(v.hasStepOutputReference.eq(bools.hasStepOutputReference));
      solver.add(v.resolutionMissing.eq(resolutionMissing));
      solver.add(decision.eq(expected));
      assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
      compared += 1;
    }
  }

  console.log(
    `Z3 cache-key decision properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
