/** Optional Bun + Z3/WASM check for the prefer-prek-over-pre-commit decision.
 * Model scope: Boolean per-job evidence (pre-commit action/command, prek
 * action/command). Command parsing and workflow structure are not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldPreferPrek,
  type PrekDecisionInput,
} from "../src/rules/shared/prek-decision.ts";

const api = await init();
try {
  const context = new api.Context("prek");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Or = context.Or.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"prek">, expected: "sat" | "unsat") {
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
    usesPreCommitAction: Bool.const("usesPreCommitAction"),
    runsPreCommit: Bool.const("runsPreCommit"),
    usesPrekAction: Bool.const("usesPrekAction"),
    runsPrek: Bool.const("runsPrek"),
  };

  const usesPreCommit = Or(v.usesPreCommitAction, v.runsPreCommit);
  const usesPrek = Or(v.usesPrekAction, v.runsPrek);
  const decision = And(usesPreCommit, Not(usesPrek));

  // A positive witness keeps the properties from being vacuous.
  await check(decision, "sat");

  // Accepted evidence requires pre-commit and excludes every prek form.
  await check(And(decision, Not(usesPreCommit)), "unsat");
  await check(And(decision, usesPrek), "unsat");

  // Pre-commit without prek is always reported.
  await check(And(usesPreCommit, Not(usesPrek), Not(decision)), "unsat");

  // No pre-commit evidence is never reported.
  await check(And(Not(usesPreCommit), decision), "unsat");

  // Broken model 1: dropping the prek exclusion must be detectable.
  const ignoresPrek = usesPreCommit;
  await check(And(ignoresPrek, v.usesPrekAction), "sat");

  // Broken model 2: recognizing only the action form must be detectable.
  const actionOnly = And(v.usesPreCommitAction, Not(usesPrek));
  await check(
    And(v.runsPreCommit, Not(v.usesPreCommitAction), Not(usesPrek), Not(actionOnly)),
    "sat",
  );

  // Differential check: all 16 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 16; bits += 1) {
    const input: PrekDecisionInput = {
      usesPreCommitAction: Boolean(bits & 1),
      runsPreCommit: Boolean(bits & 2),
      usesPrekAction: Boolean(bits & 4),
      runsPrek: Boolean(bits & 8),
    };
    const expected = shouldPreferPrek(input);

    solver.reset();
    solver.add(v.usesPreCommitAction.eq(input.usesPreCommitAction));
    solver.add(v.runsPreCommit.eq(input.runsPreCommit));
    solver.add(v.usesPrekAction.eq(input.usesPrekAction));
    solver.add(v.runsPrek.eq(input.runsPrek));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 prek decision properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
