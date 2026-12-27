/** Optional Bun + Z3/WASM check for the Blood-only missing-blood-cache rule.
 * Model scope: post-parse Boolean job/cache gates. Workflow YAML parsing,
 * command parsing, cache path classification and Windows guidance are outside
 * this model and covered by blood/src/rules/missing_blood_cache_tests.blood.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";

interface MissingBloodCacheInput {
  runsBlood: boolean;
  jobEnabled: boolean;
  reusableWorkflow: boolean;
  cacheStepEnabled: boolean;
  cachePathCoversPortable: boolean;
}

function shouldFlagMissingBloodCache(input: MissingBloodCacheInput): boolean {
  return (
    input.runsBlood &&
    input.jobEnabled &&
    !input.reusableWorkflow &&
    !(input.cacheStepEnabled && input.cachePathCoversPortable)
  );
}

const api = await init();
try {
  const context = new api.Context("missing_blood_cache");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"missing_blood_cache">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(actual, expected, `Expected ${expected}; got ${actual}: ${formula.sexpr()}`);
  }

  const v = {
    runsBlood: Bool.const("runsBlood"),
    jobEnabled: Bool.const("jobEnabled"),
    reusableWorkflow: Bool.const("reusableWorkflow"),
    cacheStepEnabled: Bool.const("cacheStepEnabled"),
    cachePathCoversPortable: Bool.const("cachePathCoversPortable"),
  };
  const covered = And(v.cacheStepEnabled, v.cachePathCoversPortable);
  const decision = And(v.runsBlood, v.jobEnabled, Not(v.reusableWorkflow), Not(covered));

  await check(decision, "sat");
  await check(And(decision, Not(v.runsBlood)), "unsat");
  await check(And(decision, Not(v.jobEnabled)), "unsat");
  await check(And(decision, v.reusableWorkflow), "unsat");
  await check(And(decision, covered), "unsat");
  await check(
    And(v.runsBlood, v.jobEnabled, Not(v.reusableWorkflow), Not(covered), Not(decision)),
    "unsat",
  );

  // Broken models must yield counterexamples rather than vacuous success.
  await check(And(And(v.runsBlood, v.jobEnabled, Not(v.reusableWorkflow)), v.cachePathCoversPortable), "sat");
  await check(And(And(v.runsBlood, v.jobEnabled, Not(v.reusableWorkflow)), v.cacheStepEnabled), "sat");

  let compared = 0;
  for (let bits = 0; bits < 32; bits += 1) {
    const input: MissingBloodCacheInput = {
      runsBlood: Boolean(bits & 1),
      jobEnabled: Boolean(bits & 2),
      reusableWorkflow: Boolean(bits & 4),
      cacheStepEnabled: Boolean(bits & 8),
      cachePathCoversPortable: Boolean(bits & 16),
    };
    const expected = shouldFlagMissingBloodCache(input);
    solver.reset();
    solver.add(v.runsBlood.eq(input.runsBlood));
    solver.add(v.jobEnabled.eq(input.jobEnabled));
    solver.add(v.reusableWorkflow.eq(input.reusableWorkflow));
    solver.add(v.cacheStepEnabled.eq(input.cacheStepEnabled));
    solver.add(v.cachePathCoversPortable.eq(input.cachePathCoversPortable));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and reference disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 missing-blood-cache gates + 2 broken-model controls passed; reference matches all ${compared} inputs (Blood unit tests cover path/command parsing).`,
  );
} finally {
  await killThreads(api.em);
}
