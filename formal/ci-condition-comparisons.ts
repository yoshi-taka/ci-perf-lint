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
import { stepConditionIsStaticallyDisabled } from "../src/rules/shared/step-disabled-decision.ts";

const api = await init();
try {
  const context = new api.Context("conditionComparisons");
  const { Bool, Int, Solver } = context;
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
  const literalCases: [string, ComparisonLiteral][] = [
    ["'true'", "string-true"],
    ["'True'", "string-true"],
    ["'false'", "string-false"],
    ["'False'", "string-false"],
    ["true", "boolean-true"],
    ["TRUE", "boolean-true"],
    ["false", "boolean-false"],
    ["FALSE", "boolean-false"],
    ["unknown", "other"],
  ];
  let compared = 0;
  for (const [raw, expectedLiteral] of literalCases) {
    const literal = classifyComparisonLiteral(raw);
    assert.equal(literal, expectedLiteral, `literal classification changed for ${raw}`);
    const kindIndex = literals.indexOf(expectedLiteral);

    solver.reset();
    solver.add(kind.eq(kindIndex));
    solver.add(cacheBroken.eq(cacheHitComparisonIsBroken(literal)));
    solver.add(stepBroken.eq(stepOutputBooleanComparisonIsBroken(literal)));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${literal}`);
    compared += 1;
  }

  // Dead-step guard: explicit false, or a provably false cache-hit equality
  // that is not inside an OR and not negated.
  const s = {
    scalarFalse: Bool.const("scalarFalse"),
    brokenCacheHit: Bool.const("brokenCacheHit"),
    hasOr: Bool.const("hasOr"),
    negated: Bool.const("negated"),
  };
  const disabled = Or(
    s.scalarFalse,
    And(s.brokenCacheHit, Not(s.hasOr), Not(s.negated)),
  );

  await check(And(s.scalarFalse, disabled), "sat");
  await check(And(s.brokenCacheHit, Not(s.hasOr), Not(s.negated), disabled), "sat");
  await check(And(disabled, Not(Or(s.scalarFalse, s.brokenCacheHit))), "unsat");
  await check(And(s.scalarFalse, Not(disabled)), "unsat");
  await check(And(disabled, Not(s.scalarFalse), Or(s.hasOr, s.negated)), "unsat");

  // Broken control: ignoring the OR/negation exceptions must be detectable.
  const ignoresExceptions = Or(s.scalarFalse, s.brokenCacheHit);
  await check(And(ignoresExceptions, s.brokenCacheHit, s.hasOr, Not(s.scalarFalse)), "sat");

  let disabledCompared = 0;
  for (let bits = 0; bits < 16; bits += 1) {
    const scalarFalse = Boolean(bits & 1);
    const brokenCacheHit = Boolean(bits & 2);
    const hasOr = Boolean(bits & 4);
    const negated = Boolean(bits & 8);
    const base = brokenCacheHit
      ? "steps.cache.outputs.cache-hit == 'false'"
      : "steps.other.outputs.x == 'true'";
    const condition = `${negated ? "!" : ""}${base}${hasOr ? " || steps.x.outputs.y == 'true'" : ""}`;
    const expected = stepConditionIsStaticallyDisabled({
      scalarIfFalse: scalarFalse,
      condition,
    });

    solver.reset();
    solver.add(s.scalarFalse.eq(scalarFalse));
    solver.add(s.brokenCacheHit.eq(brokenCacheHit));
    solver.add(s.hasOr.eq(hasOr));
    solver.add(s.negated.eq(negated));
    solver.add(disabled.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${condition}`);
    disabledCompared += 1;
  }

  console.log(
    `Z3 condition literal + dead-step properties and 3 broken-model controls passed; TS matches all ${compared} literal kinds and ${disabledCompared} disabled-step inputs.`,
  );
} finally {
  await killThreads(api.em);
}
