/** Optional Bun + Z3/WASM check for the docker-cache-export-without-import
 * decision. Model scope: Boolean per-scope facts after YAML parsing. Cache
 * value parsing, workflow structure and cross-workflow use are not proved.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import {
  shouldFlagUnmatchedCacheExport,
  type CacheExportImportInput,
} from "../src/rules/shared/docker-gha-cache.ts";

const api = await init();
try {
  const context = new api.Context("dockerGhaCache");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"dockerGhaCache">, expected: "sat" | "unsat") {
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
    exported: Bool.const("exported"),
    imported: Bool.const("imported"),
  };
  const decision = And(v.exported, Not(v.imported));

  await check(decision, "sat");

  // Every finding is an export that this workflow does not import.
  await check(And(decision, Not(v.exported)), "unsat");
  await check(And(decision, v.imported), "unsat");

  // The unmatched export is always reported.
  await check(And(v.exported, Not(v.imported), Not(decision)), "unsat");

  // Broken model: ignoring the import must be detectable.
  const ignoresImport = v.exported;
  await check(And(ignoresImport, v.imported), "sat");

  // Differential check: all 4 Boolean inputs.
  let compared = 0;
  for (let bits = 0; bits < 4; bits += 1) {
    const input: CacheExportImportInput = {
      exported: Boolean(bits & 1),
      imported: Boolean(bits & 2),
    };
    const expected = shouldFlagUnmatchedCacheExport(input);

    solver.reset();
    solver.add(v.exported.eq(input.exported));
    solver.add(v.imported.eq(input.imported));
    solver.add(decision.eq(expected));
    assert.equal(await solver.check(), "sat", `Z3 and TS disagree on ${JSON.stringify(input)}`);
    compared += 1;
  }

  console.log(
    `Z3 docker GHA cache properties + 1 broken-model control passed; TS matches all ${compared} inputs.`,
  );
} finally {
  await killThreads(api.em);
}
