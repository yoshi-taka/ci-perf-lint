/** Optional Bun + Z3/WASM check for the fixed-sleep-with-service-containers
 * decision. Model scope: Boolean per-job facts after YAML parsing. Shell
 * parsing and sleep thresholds are not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";
import {
  serviceSleepSeverity,
  type ServiceSleepDecisionInput,
} from "../src/rules/shared/service-sleep-decision.ts";

const api = await init();
try {
  const context = new api.Context("serviceSleep");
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
    hasServices: Bool.const("hasServices"),
    hasFixedSleep: Bool.const("hasFixedSleep"),
    longSleep: Bool.const("longSleep"),
  };
  const finding = And(v.hasServices, v.hasFixedSleep);
  const warning = And(finding, v.longSleep);

  // Positive witnesses for both severities.
  await check(And(warning, v.longSleep), "sat");
  await check(And(finding, Not(v.longSleep), Not(warning)), "sat");

  // Warnings require the finding and a long sleep; findings with a long sleep
  // are always warnings.
  await check(And(warning, Not(finding)), "unsat");
  await check(And(warning, Not(v.longSleep)), "unsat");
  await check(And(finding, v.longSleep, Not(warning)), "unsat");

  // Broken model 1: ignoring the long-sleep split must be detectable.
  const ignoresLongSleep = finding;
  await check(And(ignoresLongSleep, Not(v.longSleep), Not(warning)), "sat");

  // Broken model 2: ignoring services must be detectable.
  const ignoresServices = v.hasFixedSleep;
  await check(And(ignoresServices, Not(v.hasServices)), "sat");

  // Differential check: all 8 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 8; bits += 1) {
    const input: ServiceSleepDecisionInput = {
      hasServices: Boolean(bits & 1),
      hasFixedSleep: Boolean(bits & 2),
      longSleep: Boolean(bits & 4),
    };
    const expected = serviceSleepSeverity(input);

    solver.reset();
    solver.add(v.hasServices.eq(input.hasServices));
    solver.add(v.hasFixedSleep.eq(input.hasFixedSleep));
    solver.add(v.longSleep.eq(input.longSleep));
    solver.add(finding.eq(expected !== "none"));
    solver.add(warning.eq(expected === "warning"));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 service sleep properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
