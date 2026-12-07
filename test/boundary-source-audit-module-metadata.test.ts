import { expect, test } from "bun:test";
import fc from "fast-check";
import { isDeepStrictEqual } from "node:util";
import { parseSync } from "oxc-parser";
import { parseSourceAudit } from "../src/repository-diagnostics/source-audit-parser.ts";
import { moduleFactsFromModuleMetadata } from "../src/repository-diagnostics/source-audit-module-metadata.ts";
import { projectModuleFacts } from "../src/repository-diagnostics/source-shared-module.ts";

const fragments = [
  'import "side";',
  'import {} from "empty";',
  'import type {} from "type-empty";',
  'import type d from "d";',
  'import d, { a, type b } from "mixed";',
  'import * as ns from "ns";',
  'import d2, * as ns2 from "both";',
  'import { "string-name" as local } from "pkg";',
  "export {};",
  'export {} from "empty-reexport";',
  'export type {} from "type-empty-reexport";',
  'export /* comment */ {} /* comment */ from "./commented-empty";',
  'export {} // comment\nfrom "./line-commented-empty";',
  "export /* comment */ default test;",
  'import /* comment */ type {} from "commented-type";',
  'export * from "./star";',
  'export type * from "./type-star";',
  'export * as ns3 from "./star-ns";',
  'export { a as b, type c } from "./named";',
  'export type { T } from "./types";',
  'export { default } from "./default";',
  'export { "str" as other } from "./strings";',
  "export const local = 1;",
  "export { local as renamed };",
  "const late = import('./late');",
  "const template = import(`./template`);",
  "const unknown = import(somewhere);",
  "// oxlint-disable-next-line no-restricted-imports\nimport x from 'suppressed';",
  "/* oxlint-disable import/extensions */\nimport './entry';",
  '#!oxlint-disable import/extensions\nimport "./hashbang";',
  "expect(x).toMatchInlineSnapshot(`one\\ntwo`);",
];

test("module metadata reproduces the program audit", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...fragments), { minLength: 1, maxLength: 8 }),
      fc.constantFrom("ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"),
      fc.constantFrom("\n", "\r\n", "\r", "\u2028", "\u2029"),
      async (parts, extension, eol) => {
        const filename = `generated.${extension}`;
        const source = parts.join(eol);
        const metadata = await parseSourceAudit(filename, source);
        const program = await parseSourceAudit(filename, source, undefined, filename, () => {});
        expect(isDeepStrictEqual(metadata, program)).toBe(true);
      },
    ),
    { numRuns: 300, seed: 20261207 },
  );
});

test("module metadata reproduces the Playwright projection", () => {
  let projected = 0;
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom(...fragments), { minLength: 1, maxLength: 8 }),
      fc.constantFrom("ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"),
      fc.constantFrom("\n", "\r\n", "\r", "\u2028", "\u2029"),
      (parts, extension, eol) => {
        const filename = `generated.${extension}`;
        const source = parts.join(eol);
        const parsed = parseSync(filename, source);
        if (parsed.errors.length > 0) {
          return;
        }
        const projectedFacts = moduleFactsFromModuleMetadata(parsed.module, source, filename);
        if (!projectedFacts) {
          return;
        }
        projected++;
        expect(projectedFacts.facts).toEqual(projectModuleFacts(parsed.program, false));
      },
    ),
    { numRuns: 300, seed: 20261124 },
  );
  expect(projected).toBeGreaterThan(0);
});

test("comments between metadata tokens keep the projection exact or fall back", async () => {
  const barrel = 'export /* comment */ {} /* comment */ from "./side";';
  expect(await parseSourceAudit("root.ts", barrel)).toEqual(
    await parseSourceAudit("root.ts", barrel, undefined, "root.ts", () => {}),
  );

  let facts: unknown;
  const fixture = 'import { test } from "@playwright/test";\nexport /* comment */ default test;';
  await parseSourceAudit("fixtures.ts", fixture, undefined, "fixtures.ts", {
    moduleObserver: (value) => {
      facts = value;
    },
  });
  expect(facts).toMatchObject({ importsPlaywrightTest: true, exportsTest: true });
});
