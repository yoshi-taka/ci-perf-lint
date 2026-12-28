/** Optional Bun + Z3/WASM check for the matrix-artifact-name-collision decision.
 * Model scope: Boolean per-step facts after YAML parsing. Matrix expansion,
 * conditional evaluation and artifact-name parsing are not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldFlagMatrixArtifactName,
  type MatrixArtifactDecisionInput,
} from "../src/rules/shared/matrix-artifact-decision.ts";

const api = await init();
try {
  const context = new api.Context("matrixArtifact");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"matrixArtifact">, expected: "sat" | "unsat") {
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
    hasMatrix: Bool.const("hasMatrix"),
    mayHaveMultipleLegs: Bool.const("mayHaveMultipleLegs"),
    uploadsArtifact: Bool.const("uploadsArtifact"),
    nameIsStatic: Bool.const("nameIsStatic"),
    gatedByMatrix: Bool.const("gatedByMatrix"),
  };

  const decision = And(
    v.hasMatrix,
    v.mayHaveMultipleLegs,
    v.uploadsArtifact,
    v.nameIsStatic,
    Not(v.gatedByMatrix),
  );

  await check(decision, "sat");

  // Every accepted step has all the required facts and no matrix gate.
  await check(
    And(decision, Not(And(v.hasMatrix, v.mayHaveMultipleLegs, v.uploadsArtifact, v.nameIsStatic))),
    "unsat",
  );
  await check(And(decision, v.gatedByMatrix), "unsat");

  // The complete positive combination is always reported.
  await check(
    And(
      v.hasMatrix,
      v.mayHaveMultipleLegs,
      v.uploadsArtifact,
      v.nameIsStatic,
      Not(v.gatedByMatrix),
      Not(decision),
    ),
    "unsat",
  );

  // Broken model 1: dropping the matrix-gate exemption must be detectable.
  const ignoresGate = And(
    v.hasMatrix,
    v.mayHaveMultipleLegs,
    v.uploadsArtifact,
    v.nameIsStatic,
  );
  await check(And(ignoresGate, v.gatedByMatrix), "sat");

  // Broken model 2: dropping the static-name requirement must be detectable.
  const ignoresStaticName = And(
    v.hasMatrix,
    v.mayHaveMultipleLegs,
    v.uploadsArtifact,
    Not(v.gatedByMatrix),
  );
  await check(And(ignoresStaticName, Not(v.nameIsStatic)), "sat");

  // Differential check: all 32 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 32; bits += 1) {
    const input: MatrixArtifactDecisionInput = {
      hasMatrix: Boolean(bits & 1),
      mayHaveMultipleLegs: Boolean(bits & 2),
      uploadsArtifact: Boolean(bits & 4),
      nameIsStatic: Boolean(bits & 8),
      gatedByMatrix: Boolean(bits & 16),
    };
    const expected = shouldFlagMatrixArtifactName(input);

    solver.reset();
    solver.add(v.hasMatrix.eq(input.hasMatrix));
    solver.add(v.mayHaveMultipleLegs.eq(input.mayHaveMultipleLegs));
    solver.add(v.uploadsArtifact.eq(input.uploadsArtifact));
    solver.add(v.nameIsStatic.eq(input.nameIsStatic));
    solver.add(v.gatedByMatrix.eq(input.gatedByMatrix));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 matrix artifact name properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
