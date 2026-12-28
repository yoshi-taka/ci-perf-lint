/** Optional Bun + Z3/WASM check for the docker-build-load-true-unnecessary
 * decision. Model scope: Boolean per-build facts after YAML parsing.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldFlagUnusedLoadedImage,
  type DockerLoadDecisionInput,
} from "../src/rules/shared/docker-load-decision.ts";

const api = await init();
try {
  const context = new api.Context("dockerLoad");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"dockerLoad">, expected: "sat" | "unsat") {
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
    loadsImage: Bool.const("loadsImage"),
    resolvedTags: Bool.const("resolvedTags"),
    usedLater: Bool.const("usedLater"),
  };
  const decision = And(v.loadsImage, v.resolvedTags, Not(v.usedLater));

  await check(decision, "sat");

  // Every finding loads the image, has resolved tags, and is unused later.
  await check(And(decision, Not(v.loadsImage)), "unsat");
  await check(And(decision, Not(v.resolvedTags)), "unsat");
  await check(And(decision, v.usedLater), "unsat");

  // The full positive combination is always reported.
  await check(
    And(v.loadsImage, v.resolvedTags, Not(v.usedLater), Not(decision)),
    "unsat",
  );

  // Broken model 1: ignoring later use must be detectable.
  const ignoresLaterUse = And(v.loadsImage, v.resolvedTags);
  await check(And(ignoresLaterUse, v.usedLater), "sat");

  // Broken model 2: ignoring unresolved tags must be detectable.
  const ignoresUnresolvedTags = And(v.loadsImage, Not(v.usedLater));
  await check(And(ignoresUnresolvedTags, Not(v.resolvedTags)), "sat");

  // Differential check: all 8 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 8; bits += 1) {
    const input: DockerLoadDecisionInput = {
      loadsImage: Boolean(bits & 1),
      resolvedTags: Boolean(bits & 2),
      usedLater: Boolean(bits & 4),
    };
    const expected = shouldFlagUnusedLoadedImage(input);

    solver.reset();
    solver.add(v.loadsImage.eq(input.loadsImage));
    solver.add(v.resolvedTags.eq(input.resolvedTags));
    solver.add(v.usedLater.eq(input.usedLater));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 docker load properties + 2 broken-model controls passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
