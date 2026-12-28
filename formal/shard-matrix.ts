/** Optional Bun + Z3/WASM check for the matrix-shard-denominator-mismatch
 * decision. Model scope: integer denominator/count with presence flags after
 * YAML parsing. Command parsing and matrix expansion are not proved.
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";
import { shardDenominatorMismatches } from "../src/rules/shared/shard-matrix-decision.ts";

const api = await init();
try {
  const context = new api.Context("shardMatrix");
  const { Bool, Int, Solver } = context;
  const And = context.And.bind(context),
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

  const v = {
    hasDenominator: Bool.const("hasDenominator"),
    hasShardCount: Bool.const("hasShardCount"),
    denominator: Int.const("denominator"),
    shardCount: Int.const("shardCount"),
  };
  const bothKnown = And(v.hasDenominator, v.hasShardCount);
  const decision = And(bothKnown, v.denominator.neq(v.shardCount));

  // Positive witness.
  await check(And(decision, v.denominator.eq(2), v.shardCount.eq(3)), "sat");

  // Every finding has both values and they differ.
  await check(And(decision, Not(bothKnown)), "unsat");
  await check(And(decision, v.denominator.eq(v.shardCount)), "unsat");

  // Equal known values are never reported.
  await check(And(bothKnown, v.denominator.eq(v.shardCount), decision), "unsat");

  // Broken model: ignoring the inequality must be detectable.
  const ignoresInequality = bothKnown;
  await check(And(ignoresInequality, v.denominator.eq(v.shardCount)), "sat");

  // Differential check: presence flags x values 1..3.
  let compared = 0;
  for (const hasDenominator of [false, true]) {
    for (const hasShardCount of [false, true]) {
      for (let denominator = 1; denominator <= 3; denominator += 1) {
        for (let shardCount = 1; shardCount <= 3; shardCount += 1) {
          const expected = shardDenominatorMismatches(
            hasDenominator ? denominator : undefined,
            hasShardCount ? shardCount : undefined,
          );

          solver.reset();
          solver.add(v.hasDenominator.eq(hasDenominator));
          solver.add(v.hasShardCount.eq(hasShardCount));
          solver.add(v.denominator.eq(denominator));
          solver.add(v.shardCount.eq(shardCount));
          solver.add(decision.eq(expected));
          assert.equal(
            await solver.check(),
            "sat",
            `Z3 and TS disagree on ${denominator}/${shardCount} (${hasDenominator}, ${hasShardCount})`,
          );
          compared += 1;
        }
      }
    }
  }

  console.log(
    `Z3 shard denominator properties + 1 broken-model control passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
