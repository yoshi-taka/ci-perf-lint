/** Optional Bun + Z3/WASM check for the Blood-only submodule filter propagation rule.
 * Model scope: post-parse Boolean job/checkout gates. Input parsing, checkout
 * version parsing and runner resolution are outside this model and covered by
 * blood/src/rules/prefer_submodule_filter_propagation_tests.blood.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";

interface SubmoduleFilterDecisionInput {
  jobEnabled: boolean;
  reusableWorkflow: boolean;
  usesContainer: boolean;
  standardHostedRunner: boolean;
  windows: boolean;
  supportedCheckoutMajor: boolean;
  explicitNonEmptyFilter: boolean;
  submodulesEnabled: boolean;
}

function shouldFlagSubmoduleFilter(input: SubmoduleFilterDecisionInput): boolean {
  return (
    input.jobEnabled &&
    !input.reusableWorkflow &&
    !input.usesContainer &&
    input.standardHostedRunner &&
    !input.windows &&
    input.supportedCheckoutMajor &&
    input.explicitNonEmptyFilter &&
    input.submodulesEnabled
  );
}

const api = await init();
try {
  const context = new api.Context("prefer_submodule_filter_propagation");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"prefer_submodule_filter_propagation">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(actual, expected, `Expected ${expected}; got ${actual}: ${formula.sexpr()}`);
  }

  const v = {
    jobEnabled: Bool.const("jobEnabled"),
    reusableWorkflow: Bool.const("reusableWorkflow"),
    usesContainer: Bool.const("usesContainer"),
    standardHostedRunner: Bool.const("standardHostedRunner"),
    windows: Bool.const("windows"),
    supportedCheckoutMajor: Bool.const("supportedCheckoutMajor"),
    explicitNonEmptyFilter: Bool.const("explicitNonEmptyFilter"),
    submodulesEnabled: Bool.const("submodulesEnabled"),
  };
  const decision = And(
    v.jobEnabled,
    Not(v.reusableWorkflow),
    Not(v.usesContainer),
    v.standardHostedRunner,
    Not(v.windows),
    v.supportedCheckoutMajor,
    v.explicitNonEmptyFilter,
    v.submodulesEnabled,
  );

  await check(decision, "sat");
  await check(And(decision, Not(v.jobEnabled)), "unsat");
  await check(And(decision, v.reusableWorkflow), "unsat");
  await check(And(decision, v.usesContainer), "unsat");
  await check(And(decision, Not(v.standardHostedRunner)), "unsat");
  await check(And(decision, v.windows), "unsat");
  await check(And(decision, Not(v.supportedCheckoutMajor)), "unsat");
  await check(And(decision, Not(v.explicitNonEmptyFilter)), "unsat");
  await check(And(decision, Not(v.submodulesEnabled)), "unsat");

  // Broken models: dropping explicit-filter or Windows guards must fail.
  await check(And(v.jobEnabled, Not(v.reusableWorkflow), Not(v.usesContainer), v.standardHostedRunner, Not(v.windows), v.supportedCheckoutMajor, v.submodulesEnabled, Not(v.explicitNonEmptyFilter)), "sat");
  await check(And(v.jobEnabled, Not(v.reusableWorkflow), Not(v.usesContainer), v.standardHostedRunner, v.supportedCheckoutMajor, v.explicitNonEmptyFilter, v.submodulesEnabled, v.windows), "sat");

  let compared = 0;
  for (let bits = 0; bits < 256; bits += 1) {
    const input: SubmoduleFilterDecisionInput = {
      jobEnabled: Boolean(bits & 1),
      reusableWorkflow: Boolean(bits & 2),
      usesContainer: Boolean(bits & 4),
      standardHostedRunner: Boolean(bits & 8),
      windows: Boolean(bits & 16),
      supportedCheckoutMajor: Boolean(bits & 32),
      explicitNonEmptyFilter: Boolean(bits & 64),
      submodulesEnabled: Boolean(bits & 128),
    };
    const expected = shouldFlagSubmoduleFilter(input);
    solver.reset();
    solver.add(v.jobEnabled.eq(input.jobEnabled));
    solver.add(v.reusableWorkflow.eq(input.reusableWorkflow));
    solver.add(v.usesContainer.eq(input.usesContainer));
    solver.add(v.standardHostedRunner.eq(input.standardHostedRunner));
    solver.add(v.windows.eq(input.windows));
    solver.add(v.supportedCheckoutMajor.eq(input.supportedCheckoutMajor));
    solver.add(v.explicitNonEmptyFilter.eq(input.explicitNonEmptyFilter));
    solver.add(v.submodulesEnabled.eq(input.submodulesEnabled));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and reference disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 submodule-filter gates + 2 broken-model controls passed; reference matches all ${compared} inputs (Blood unit tests cover input/version parsing).`,
  );
} finally {
  await killThreads(api.em);
}
