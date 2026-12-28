/** Optional Bun + Z3/WASM check for the reusable-workflow-redundant-matrix
 * decision. Model scope: Boolean per-call facts after YAML parsing. Matrix
 * expansion and expression parsing are not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldFlagReusableMatrix,
  type ReusableMatrixDecisionInput,
} from "../src/rules/shared/reusable-workflow-matrix-decision.ts";

const api = await init();
try {
  const context = new api.Context("reusableMatrix");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"reusableMatrix">, expected: "sat" | "unsat") {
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
    matrixPresent: Bool.const("matrixPresent"),
    multiLeg: Bool.const("multiLeg"),
    matrixReferenced: Bool.const("matrixReferenced"),
  };
  const decision = And(v.matrixPresent, v.multiLeg, Not(v.matrixReferenced));

  await check(decision, "sat");

  // Accepted calls have a matrix, multiple legs and no matrix reference.
  await check(And(decision, Not(And(v.matrixPresent, v.multiLeg))), "unsat");
  await check(And(decision, v.matrixReferenced), "unsat");

  // The full positive combination is always reported.
  await check(
    And(v.matrixPresent, v.multiLeg, Not(v.matrixReferenced), Not(decision)),
    "unsat",
  );

  // Broken model 1: ignoring the matrix reference must be detectable.
  const ignoresReference = And(v.matrixPresent, v.multiLeg);
  await check(And(ignoresReference, v.matrixReferenced), "sat");

  // Broken model 2: ignoring the leg count must be detectable.
  const ignoresLegs = And(v.matrixPresent, Not(v.matrixReferenced));
  await check(And(ignoresLegs, Not(v.multiLeg)), "sat");

  // Differential check: all 8 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 8; bits += 1) {
    const input: ReusableMatrixDecisionInput = {
      matrixPresent: Boolean(bits & 1),
      multiLeg: Boolean(bits & 2),
      matrixReferenced: Boolean(bits & 4),
    };
    const expected = shouldFlagReusableMatrix(input);

    solver.reset();
    solver.add(v.matrixPresent.eq(input.matrixPresent));
    solver.add(v.multiLeg.eq(input.multiLeg));
    solver.add(v.matrixReferenced.eq(input.matrixReferenced));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 reusable matrix properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
