/** Optional Bun + Z3/WASM check for Make parallel-control precedence.
 * Model scope: Boolean command/env sources after shell and YAML parsing.
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";
import { makeNeedsParallelControl } from "../src/rules/shared/make-build-commands.ts";

const api = await init();
try {
  const context = new api.Context("makeParallel");
  const { Bool, Solver } = context;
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
    command: Bool.const("commandParallel"),
    makeFlags: Bool.const("makeFlagsParallel"),
    gnuMakeFlags: Bool.const("gnuMakeFlagsParallel"),
  };
  const decision = And(Not(v.command), Not(v.makeFlags), Not(v.gnuMakeFlags));

  await check(decision, "sat");
  await check(And(decision, v.command), "unsat");
  await check(And(decision, v.makeFlags), "unsat");
  await check(And(decision, v.gnuMakeFlags), "unsat");

  const ignoresGnuMakeFlags = And(Not(v.command), Not(v.makeFlags));
  await check(And(ignoresGnuMakeFlags, v.gnuMakeFlags), "sat");

  const ignoresMakeFlags = And(Not(v.command), Not(v.gnuMakeFlags));
  await check(And(ignoresMakeFlags, v.makeFlags), "sat");

  let compared = 0;
  for (let bits = 0; bits < 8; bits += 1) {
    const input = {
      commandParallel: Boolean(bits & 1),
      makeFlagsParallel: Boolean(bits & 2),
      gnuMakeFlagsParallel: Boolean(bits & 4),
    };
    const expected = makeNeedsParallelControl(input);

    solver.reset();
    solver.add(v.command.eq(input.commandParallel));
    solver.add(v.makeFlags.eq(input.makeFlagsParallel));
    solver.add(v.gnuMakeFlags.eq(input.gnuMakeFlagsParallel));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 Make parallel properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
