import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

test("standalone package owns the CLI without a scoped dependency", async () => {
  const manifest = JSON.parse(
    await readFile(path.join(import.meta.dir, "../package.json"), "utf8"),
  );
  expect(manifest.name).toBe("ci-perf-lint");
  expect(manifest.bin).toEqual({ "ci-perf-lint": "./dist/cli.js" });
  expect(manifest.files).toContain("dist/cli.js");
  expect(manifest.dependencies).not.toHaveProperty("@yoshi-taka/ci-perf-lint");
});

test("published README uses portable links and keeps example lines within 64 columns", async () => {
  const root = path.resolve(import.meta.dir, "..");
  const readme = await readFile(path.join(root, "README.md"), "utf8");
  expect(readme).toContain('src="https://raw.githubusercontent.com/');
  expect(readme).not.toMatch(/(?:src|href)="\.|\]\((?:\.\/)?docs\//);
  for (const block of readme.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    for (const line of (block[1] ?? "").split("\n")) {
      expect(line.length).toBeLessThanOrEqual(64);
    }
  }
});
