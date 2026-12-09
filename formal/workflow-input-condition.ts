/** Optional Bun + Z3/WASM check for the workflow-input-condition-type
 * decision. Model scope: declared type, usage class and event-inputs flag
 * after YAML parsing. Expression parsing is not proved here.
 */
import assert from "node:assert/strict";
import { init, killThreads } from "z3-solver";
import {
  workflowInputConditionIsBroken,
  type DeclaredInputType,
  type InputUsage,
} from "../src/rules/shared/workflow-input-condition-decision.ts";

const api = await init();
try {
  const context = new api.Context("workflowInputCondition");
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

  // typeKind: 0 boolean, 1 number, 2 string, 3 unknown.
  // usageKind: 0 bare, 1 string literal, 2 Boolean literal, 3 number literal, 4 other.
  const typeKind = Int.const("typeKind");
  const usageKind = Int.const("usageKind");
  const viaEventInputs = Bool.const("viaEventInputs");

  const typeBoolean = typeKind.eq(0);
  const typeString = typeKind.eq(2);
  const usageBare = usageKind.eq(0);
  const usageString = usageKind.eq(1);
  const usageBoolean = usageKind.eq(2);

  const broken = Or(
    And(typeBoolean, viaEventInputs, Or(usageBare, usageBoolean)),
    And(typeBoolean, Not(viaEventInputs), usageString),
    And(typeString, usageBoolean),
  );

  // Positive witnesses for each accepted shape.
  await check(And(typeBoolean, Not(viaEventInputs), usageString, broken), "sat");
  await check(And(typeBoolean, viaEventInputs, usageBare, broken), "sat");
  await check(And(typeString, usageBoolean, broken), "sat");

  // Only boolean and string declarations can be broken.
  await check(And(broken, Not(Or(typeBoolean, typeString))), "unsat");

  // The exact accepted combinations.
  await check(And(typeBoolean, Not(viaEventInputs), usageString, Not(broken)), "unsat");
  await check(And(typeString, usageBoolean, Not(broken)), "unsat");
  await check(And(typeBoolean, viaEventInputs, usageBare, Not(broken)), "unsat");

  // The correct workarounds stay silent: quoted comparison through
  // github.event.inputs, and a bare Boolean from inputs.
  await check(And(typeBoolean, viaEventInputs, usageString, broken), "unsat");
  await check(And(typeBoolean, Not(viaEventInputs), usageBare, broken), "unsat");

  // A bare string input (the rejected broad rule) is not broken.
  await check(And(typeString, usageBare, broken), "unsat");

  // Broken control: ignoring the github.event.inputs stringification must be
  // detectable.
  const ignoresEventStringification = Or(
    And(typeBoolean, usageString),
    And(typeString, usageBoolean),
  );
  await check(
    And(typeBoolean, usageBare, viaEventInputs, Not(ignoresEventStringification)),
    "sat",
  );

  // Differential check against the TypeScript decision.
  const types: DeclaredInputType[] = ["boolean", "number", "string", "unknown"];
  const usages: InputUsage[] = [
    "bare",
    "string-literal",
    "boolean-literal",
    "number-literal",
    "other",
  ];
  let compared = 0;
  for (const [typeIndex, declaredType] of types.entries()) {
    for (const [usageIndex, usage] of usages.entries()) {
      for (const viaEvent of [false, true]) {
        const expected = workflowInputConditionIsBroken({
          declaredType,
          usage,
          viaEventInputs: viaEvent,
        });

        solver.reset();
        solver.add(typeKind.eq(typeIndex));
        solver.add(usageKind.eq(usageIndex));
        solver.add(viaEventInputs.eq(viaEvent));
        solver.add(broken.eq(expected));
        assert.equal(
          await solver.check(),
          "sat",
          `Z3 and TS disagree on ${declaredType}/${usage}/viaEvent=${viaEvent}`,
        );
        compared += 1;
      }
    }
  }

  console.log(
    `Z3 workflow input condition properties + 1 broken-model control passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
