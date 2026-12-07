import { expect, test } from "bun:test";
import { Glob } from "bun";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { testTempRoot } from "./temp-root.ts";

const allowed = new Set(["test/temp-root.ts", "test/test-temp-root.test.ts"]);
const forbidden = /\b(?:os\.)?tmpdir\s*\(/;

test("test sources use the runner-owned temp root", async () => {
  const root = path.resolve(import.meta.dir, "..");
  const offenders: string[] = [];
  for (const file of new Glob("test/**/*.ts").scanSync({ cwd: root })) {
    if (allowed.has(file) || file.includes("fixtures/")) {
      continue;
    }
    const text = await readFile(path.join(root, file), "utf8");
    if (forbidden.test(text)) {
      offenders.push(file);
    }
  }
  expect(offenders).toEqual([]);
});

test("a missing temp directory is created instead of failing with ENOENT", () => {
  const missing = path.join(testTempRoot(), "missing", "tmp");
  const result = spawnSync(
    process.execPath,
    [
      "--eval",
      `import { testTempRoot } from ${JSON.stringify(path.join(import.meta.dir, "temp-root.ts"))}; console.log(testTempRoot())`,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, TMPDIR: missing, TEMP: missing, TMP: missing },
    },
  );
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim().startsWith(path.join(missing, "apl-tmp-"))).toBe(true);
});
