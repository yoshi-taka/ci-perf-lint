import { expect, test } from "bun:test";
import path from "node:path";
import {
  auditSourceFile,
  createOmittedExtensionResolver,
  createSourceAuditWorkerPool,
  sourceAuditWorkerCount,
} from "../src/repository-diagnostics/source-audit-workers.ts";

const cliEntry = path.join(import.meta.dir, "../src/cli.ts");

test("worker count is capped by the machine and the workload", () => {
  expect(sourceAuditWorkerCount(10_000, 16)).toBe(4);
  expect(sourceAuditWorkerCount(10_000, 4)).toBe(3);
  expect(sourceAuditWorkerCount(10_000, 2)).toBe(1);
  expect(sourceAuditWorkerCount(10_000, 1)).toBe(1);
  expect(sourceAuditWorkerCount(2, 16)).toBe(2);
});

test("small inventories stay inline", () => {
  expect(createSourceAuditWorkerPool({ files: ["a.ts"], entry: cliEntry })).toBeUndefined();
});

test("workers reproduce inline audit facts and stop after disposal", async () => {
  const inventory = Array.from({ length: 1_000 }, (_, index) => `f${index}.ts`);
  const sources = [
    {
      filename: "a.ts",
      source: 'import { Button } from "@mui/material"; export * from "./barrel";',
    },
    { filename: "b.ts", source: 'import type { X } from "./x"; export { y } from "./y";' },
    { filename: "c.js", source: 'import { join } from "node:path"; export default join;' },
    { filename: "broken.ts", source: "const broken = ;" },
    { filename: "snapshot.test.ts", source: "expect(x).toMatchInlineSnapshot(`one\\ntwo`);" },
  ];
  const files = [...inventory, ...sources.map((entry) => entry.filename)];
  const pool = createSourceAuditWorkerPool({ files, entry: cliEntry, count: 2 });
  expect(pool?.concurrency).toBe(2);
  const resolveOmittedExtension = createOmittedExtensionResolver(new Set(files));
  for (const { filename, source } of sources) {
    const expected = await auditSourceFile(
      filename,
      source,
      resolveOmittedExtension(filename),
      true,
    );
    const result = await pool!.run({ filename, source, negative: true });
    expect(result?.ok).toBe(true);
    if (result?.ok) {
      expect({ audit: result.audit, module: result.module }).toEqual(expected);
    }
  }
  await pool!.dispose();
  expect(
    await pool!.run({ filename: "a.ts", source: "const a = 1;", negative: true }),
  ).toBeUndefined();
});
