/** Optional Bun + Z3/WASM check for the Dockerfile apt-upgrade decision.
 * Model scope: Boolean action class and simulation flag after shell parsing.
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";
import {
  aptUpgradeIsWasteful,
  type AptPackageAction,
} from "../src/repository-diagnostics/docker-apt-upgrade-decision.ts";

const api = await init();
try {
  const context = new api.Context("aptUpgrade");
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
    upgradeAction: Bool.const("upgradeAction"),
    simulated: Bool.const("simulated"),
  };
  const decision = And(v.upgradeAction, Not(v.simulated));

  await check(decision, "sat");
  await check(And(decision, Not(v.upgradeAction)), "unsat");
  await check(And(decision, v.simulated), "unsat");
  await check(And(v.upgradeAction, Not(v.simulated), Not(decision)), "unsat");

  // Broken model: ignoring simulation must be detectable.
  const ignoresSimulation = v.upgradeAction;
  await check(And(ignoresSimulation, v.simulated), "sat");

  // Differential check over every action and simulation flag.
  const actions: AptPackageAction[] = [
    "upgrade",
    "dist-upgrade",
    "full-upgrade",
    "update",
    "install",
    "other",
  ];
  const upgradeActions = new Set<AptPackageAction>(["upgrade", "dist-upgrade", "full-upgrade"]);
  let compared = 0;
  for (const action of actions) {
    for (const simulated of [false, true]) {
      const expected = aptUpgradeIsWasteful(action, simulated);

      solver.reset();
      solver.add(v.upgradeAction.eq(upgradeActions.has(action)));
      solver.add(v.simulated.eq(simulated));
      solver.add(decision.eq(expected));
      assert.equal(
        await solver.check(),
        "sat",
        `Z3 and TS disagree on ${action} (simulated=${simulated})`,
      );
      compared += 1;
    }
  }

  console.log(
    `Z3 apt upgrade properties + 1 broken-model control passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
