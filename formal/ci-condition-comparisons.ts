/** Optional Bun + Z3/WASM check for the CI condition literal rules.
 * Model scope: one literal kind per comparison, after YAML and expression
 * parsing. The regexes and workflow structure are not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";
import {
  cacheHitComparisonIsBroken,
  classifyComparisonLiteral,
  stepOutputBooleanComparisonIsBroken,
  type ComparisonLiteral,
} from "../src/rules/shared/ci-condition-literals.ts";

const api = await init();
try {
  const context = new api.Context("conditionComparisons");
  const { Int, Solver } = context;
  const And = context.And.bind(context),
    Or = context.Or.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: ReturnType<typeof And>, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(
      actual,
      expected,
      `Expected ${expected}; got ${actual}${actual === "unknown" ? ` (${solver.reasonUnknown()})` : ""}: ${formula.sexpr()}`,
    );
  }

  // 0 string-true, 1 string-false, 2 boolean-true, 3 boolean-false, 4 other.
  const kind = Int.const("kind");
  const cacheBroken = Or(kind.eq(1), kind.eq(3));
  const stepBroken = Or(kind.eq(2), kind.eq(3));

  const isCacheFalse = Or(kind.eq(1), kind.eq(3));
  const isStepBoolean = Or(kind.eq(2), kind.eq(3));

  // Positive witnesses.
  await check(And(cacheBroken, kind.eq(1)), "sat");
  await check(And(stepBroken, kind.eq(2)), "sat");

  // Detected literals are exactly the impossible cache-hit values and the
  // Boolean output values.
  await check(And(cacheBroken, Not(isCacheFalse)), "unsat");
  await check(And(stepBroken, Not(isStepBoolean)), "unsat");

  // A quoted true is never flagged by either rule.
  await check(And(cacheBroken, kind.eq(0)), "unsat");
  await check(And(stepBroken, kind.eq(0)), "unsat");

  // Broken control 1: flagging quoted true must be detectable.
  const mutantCache = Or(kind.eq(0), kind.eq(1));
  await check(And(mutantCache, kind.eq(0)), "sat");

  // Broken control 2: treating the string 'true' as a Boolean must be detectable.
  const mutantStep = Or(kind.eq(0), kind.eq(2));
  await check(And(mutantStep, kind.eq(0)), "sat");

  // Differential check against the TypeScript literal classifiers.
  const literals: ComparisonLiteral[] = [
    "string-true",
    "string-false",
    "boolean-true",
    "boolean-false",
    "other",
  ];
  const rawByKind = ["'true'", "'false'", "true", "false", "unknown"];
  let compared = 0;
  for (const [index, raw] of rawByKind.entries()) {
    const literal = classifyComparisonLiteral(raw);
    assert.equal(literal, literals[index]!, `literal classification changed for ${raw}`);

    solver.reset();
    solver.add(kind.eq(index));
    solver.add(cacheBroken.eq(cacheHitComparisonIsBroken(literal)));
    solver.add(stepBroken.eq(stepOutputBooleanComparisonIsBroken(literal)));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${literal}`);
    compared += 1;
  }

  console.log(
    `Z3 condition literal properties + 2 broken-model controls passed; TS matches all ${compared} literal kinds.`,
  );
} finally {
  await killThreads(api.em);
}
