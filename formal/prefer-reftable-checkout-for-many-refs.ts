/** Optional Bun + Z3/WASM check for the Blood-only reftable checkout rule.
 * Model scope: post-parse Boolean gates and score threshold. Repo ref/file
 * counting, git config parsing, checkout version parsing and runner resolution
 * are outside this model and covered by blood/src/rules/prefer_reftable_checkout_for_many_refs_tests.blood.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";

interface ReftableDecisionInput {
  refCountKnown: boolean;
  manyRefs: boolean;
  jobEnabled: boolean;
  reusableWorkflow: boolean;
  usesContainer: boolean;
  standardHostedRunner: boolean;
  windows: boolean;
  supportedCheckoutMajor: boolean;
  fetchDepthZero: boolean;
  explicitRefStorageInput: boolean;
  reftableConfiguredBefore: boolean;
}

function shouldFlagReftableCheckout(input: ReftableDecisionInput): boolean {
  return (
    input.refCountKnown &&
    input.manyRefs &&
    input.jobEnabled &&
    !input.reusableWorkflow &&
    !input.usesContainer &&
    input.standardHostedRunner &&
    !input.windows &&
    input.supportedCheckoutMajor &&
    input.fetchDepthZero &&
    !input.explicitRefStorageInput &&
    !input.reftableConfiguredBefore
  );
}

const api = await init();
try {
  const context = new api.Context("prefer_reftable_checkout");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"prefer_reftable_checkout">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(actual, expected, `Expected ${expected}; got ${actual}: ${formula.sexpr()}`);
  }

  const v = {
    refCountKnown: Bool.const("refCountKnown"),
    manyRefs: Bool.const("manyRefs"),
    jobEnabled: Bool.const("jobEnabled"),
    reusableWorkflow: Bool.const("reusableWorkflow"),
    usesContainer: Bool.const("usesContainer"),
    standardHostedRunner: Bool.const("standardHostedRunner"),
    windows: Bool.const("windows"),
    supportedCheckoutMajor: Bool.const("supportedCheckoutMajor"),
    fetchDepthZero: Bool.const("fetchDepthZero"),
    explicitRefStorageInput: Bool.const("explicitRefStorageInput"),
    reftableConfiguredBefore: Bool.const("reftableConfiguredBefore"),
  };
  const decision = And(
    v.refCountKnown,
    v.manyRefs,
    v.jobEnabled,
    Not(v.reusableWorkflow),
    Not(v.usesContainer),
    v.standardHostedRunner,
    Not(v.windows),
    v.supportedCheckoutMajor,
    v.fetchDepthZero,
    Not(v.explicitRefStorageInput),
    Not(v.reftableConfiguredBefore),
  );

  await check(decision, "sat");
  await check(And(decision, Not(v.refCountKnown)), "unsat");
  await check(And(decision, Not(v.manyRefs)), "unsat");
  await check(And(decision, Not(v.jobEnabled)), "unsat");
  await check(And(decision, v.reusableWorkflow), "unsat");
  await check(And(decision, v.usesContainer), "unsat");
  await check(And(decision, Not(v.standardHostedRunner)), "unsat");
  await check(And(decision, v.windows), "unsat");
  await check(And(decision, Not(v.supportedCheckoutMajor)), "unsat");
  await check(And(decision, Not(v.fetchDepthZero)), "unsat");
  await check(And(decision, v.explicitRefStorageInput), "unsat");
  await check(And(decision, v.reftableConfiguredBefore), "unsat");

  // Broken models: dropping either ref-count or reftable-config guard must fail.
  const ignoresRefCount = And(
    v.refCountKnown,
    v.jobEnabled,
    Not(v.reusableWorkflow),
    Not(v.usesContainer),
    v.standardHostedRunner,
    Not(v.windows),
    v.supportedCheckoutMajor,
    v.fetchDepthZero,
    Not(v.explicitRefStorageInput),
    Not(v.reftableConfiguredBefore),
  );
  await check(And(ignoresRefCount, Not(v.manyRefs)), "sat");
  const ignoresReftableConfig = And(
    v.refCountKnown,
    v.manyRefs,
    v.jobEnabled,
    Not(v.reusableWorkflow),
    Not(v.usesContainer),
    v.standardHostedRunner,
    Not(v.windows),
    v.supportedCheckoutMajor,
    v.fetchDepthZero,
    Not(v.explicitRefStorageInput),
  );
  await check(And(ignoresReftableConfig, v.reftableConfiguredBefore), "sat");

  let compared = 0;
  for (let bits = 0; bits < 2048; bits += 1) {
    const input: ReftableDecisionInput = {
      refCountKnown: Boolean(bits & 1),
      manyRefs: Boolean(bits & 2),
      jobEnabled: Boolean(bits & 4),
      reusableWorkflow: Boolean(bits & 8),
      usesContainer: Boolean(bits & 16),
      standardHostedRunner: Boolean(bits & 32),
      windows: Boolean(bits & 64),
      supportedCheckoutMajor: Boolean(bits & 128),
      fetchDepthZero: Boolean(bits & 256),
      explicitRefStorageInput: Boolean(bits & 512),
      reftableConfiguredBefore: Boolean(bits & 1024),
    };
    const expected = shouldFlagReftableCheckout(input);
    solver.reset();
    solver.add(v.refCountKnown.eq(input.refCountKnown));
    solver.add(v.manyRefs.eq(input.manyRefs));
    solver.add(v.jobEnabled.eq(input.jobEnabled));
    solver.add(v.reusableWorkflow.eq(input.reusableWorkflow));
    solver.add(v.usesContainer.eq(input.usesContainer));
    solver.add(v.standardHostedRunner.eq(input.standardHostedRunner));
    solver.add(v.windows.eq(input.windows));
    solver.add(v.supportedCheckoutMajor.eq(input.supportedCheckoutMajor));
    solver.add(v.fetchDepthZero.eq(input.fetchDepthZero));
    solver.add(v.explicitRefStorageInput.eq(input.explicitRefStorageInput));
    solver.add(v.reftableConfiguredBefore.eq(input.reftableConfiguredBefore));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and reference disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 reftable-checkout gates + 2 broken-model controls passed; reference matches all ${compared} inputs (Blood unit tests cover counting/config parsing).`,
  );
} finally {
  await killThreads(api.em);
}
