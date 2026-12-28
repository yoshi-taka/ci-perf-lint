/** Optional Bun + Z3/WASM check for the Buildkite parallelism decision.
 * Model scope: Boolean per-step facts after YAML parsing. Command tracing and
 * plugin detection are not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";
import {
  buildkiteParallelismSeverity,
  type BuildkiteParallelismInput,
} from "../src/rules/shared/buildkite-parallelism-decision.ts";

const api = await init();
try {
  const context = new api.Context("buildkiteParallelism");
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
    parallel: Bool.const("parallel"),
    splitSignal: Bool.const("splitSignal"),
    opaqueCommand: Bool.const("opaqueCommand"),
  };
  const finding = And(v.parallel, Not(v.splitSignal));
  const warning = And(finding, Not(v.opaqueCommand));
  const suggestion = And(finding, v.opaqueCommand);

  // Positive witnesses for both severities.
  await check(warning, "sat");
  await check(suggestion, "sat");

  // A finding requires parallelism without a split signal.
  await check(And(finding, Not(v.parallel)), "unsat");
  await check(And(finding, v.splitSignal), "unsat");

  // Severity follows command opacity.
  await check(And(warning, v.opaqueCommand), "unsat");
  await check(And(suggestion, Not(v.opaqueCommand)), "unsat");

  // Broken model 1: ignoring the split signal must be detectable.
  const ignoresSplit = v.parallel;
  await check(And(ignoresSplit, v.splitSignal, Not(finding)), "sat");

  // Broken model 2: ignoring opacity must be detectable.
  const alwaysWarning = finding;
  await check(And(alwaysWarning, v.opaqueCommand, Not(warning)), "sat");

  // Differential check: all 8 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 8; bits += 1) {
    const input: BuildkiteParallelismInput = {
      parallel: Boolean(bits & 1),
      splitSignal: Boolean(bits & 2),
      opaqueCommand: Boolean(bits & 4),
    };
    const expected = buildkiteParallelismSeverity(input);

    solver.reset();
    solver.add(v.parallel.eq(input.parallel));
    solver.add(v.splitSignal.eq(input.splitSignal));
    solver.add(v.opaqueCommand.eq(input.opaqueCommand));
    solver.add(finding.eq(expected !== "none"));
    solver.add(warning.eq(expected === "warning"));
    solver.add(suggestion.eq(expected === "suggestion"));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 Buildkite parallelism properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
