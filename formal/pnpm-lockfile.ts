/** Optional Bun + Z3/WASM check for pnpm lockfile dependency entries.
 * Model scope: post-YAML shape of one entry. Document selection, tab
 * normalization and YAML parsing are outside it and covered by ordinary tests.
 */
import assert from "node:assert/strict";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import { pnpmDependencyVersion } from "../src/root-lockfile-versions.ts";

const api = await init();
try {
  const context = new api.Context("pnpmLockfile");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context),
    Or = context.Or.bind(context),
    Implies = context.Implies.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"pnpmLockfile">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(
      actual,
      expected,
      `Expected ${expected}; got ${actual}${actual === "unknown" ? ` (${solver.reasonUnknown()})` : ""}: ${formula.sexpr()}`,
    );
  }

  const entryString = Bool.const("entryString");
  const entryObject = Bool.const("entryObject");
  const hasVersionField = Bool.const("hasVersionField");
  const hasSpecifierField = Bool.const("hasSpecifierField");
  const stringIsExact = Bool.const("stringIsExact");
  const versionIsExact = Bool.const("versionIsExact");
  const specifierIsExact = Bool.const("specifierIsExact");

  /* Realizable entry shapes: one kind, and fields only on objects. */
  const shape = And(
    Not(And(entryString, entryObject)),
    Implies(hasVersionField, entryObject),
    Implies(hasSpecifierField, entryObject),
  );

  /* Implementation: an exact string or version field wins. When an object has
     no version field, an exact specifier (including a `with`-bound entry)
     determines the version; ranges are ignored. */
  const implementation = Or(
    And(entryString, stringIsExact),
    And(entryObject, hasVersionField, versionIsExact),
    And(entryObject, Not(hasVersionField), hasSpecifierField, specifierIsExact),
  );

  /* Declarative intent: the reader reports a version exactly when the selected
     entry carries an exact registry version in a version-bearing position. */
  const specification = Or(
    And(entryString, stringIsExact),
    And(entryObject, hasVersionField, versionIsExact),
    And(entryObject, Not(hasVersionField), hasSpecifierField, specifierIsExact),
  );

  await check(And(shape, implementation.neq(specification)), "unsat");
  await check(And(shape, implementation), "sat");

  /* Broken model 1: any string entry is accepted, including catalog:, link:
     and workspace: specifiers. */
  const acceptsAnyString = Or(entryString, And(entryObject, hasVersionField));
  await check(And(shape, Not(stringIsExact), acceptsAnyString, Not(specification)), "sat");

  /* Broken model 2: an exact specifier without a version field is rejected. */
  const ignoresSpecifierFallback = Or(
    And(entryString, stringIsExact),
    And(entryObject, hasVersionField, versionIsExact),
  );
  await check(
    And(
      shape,
      entryObject,
      Not(hasVersionField),
      hasSpecifierField,
      specifierIsExact,
      Not(ignoresSpecifierFallback),
    ),
    "sat",
  );

  /* Differential table against the real TypeScript helper. */
  const entries: [string, unknown, boolean][] = [
    ["exact string", "1.2.3", true],
    ["peer-suffixed string", "1.2.3(peer@2.0.0)", true],
    ["npm alias string", "npm:other@1.2.3", true],
    ["range string", "^1.2.3", false],
    ["catalog string", "catalog:", false],
    ["workspace string", "workspace:*", false],
    ["link string", "link:../pkg", false],
    ["object version", { version: "1.2.3" }, true],
    ["object peer version", { version: "1.2.3(peer@2.0.0)" }, true],
    ["object link version", { version: "link:../pkg" }, false],
    ["object specifier only", { specifier: "1.2.3" }, true],
    ["object specifier with peer bindings", { specifier: "1.2.3", with: { peer: "1.0.0" } }, true],
    ["object alias specifier", { specifier: "npm:other@1.2.3" }, true],
    ["object range specifier", { specifier: "^1.2.3" }, false],
    [
      "object invalid version with exact specifier",
      { version: "link:../pkg", specifier: "1.2.3" },
      false,
    ],
    ["empty object", {}, false],
    ["missing entry", undefined, false],
  ];
  let compared = 0;
  for (const [name, entry, expected] of entries) {
    assert.equal(
      pnpmDependencyVersion(entry) !== undefined,
      expected,
      `pnpm dependency entry ${name}`,
    );
    compared += 1;
  }

  console.log(
    `Z3 pnpm lockfile entry properties + 2 broken-model controls passed; TS matches ${compared} concrete entries.`,
  );
} finally {
  await killThreads(api.em);
}
