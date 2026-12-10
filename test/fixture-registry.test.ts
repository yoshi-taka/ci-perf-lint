import { expect, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fixtures } from "./fixtures.ts";

test("every registered fixture is an existing directory", async () => {
  const missing: string[] = [];
  await Promise.all(
    Object.entries(fixtures).map(async ([name, directory]) => {
      const info = await stat(directory).catch(() => undefined);
      if (!info?.isDirectory()) {
        missing.push(name);
      }
    }),
  );
  expect(missing.sort()).toEqual([]);
});

test("every fixture directory is registered", async () => {
  const root = path.join(import.meta.dir, "fixtures");
  const entries = await readdir(root, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const registered = new Set(Object.values<string>(fixtures).map((dir) => path.basename(dir)));
  expect(directories.filter((name) => !registered.has(name))).toEqual([]);
});

test("fixture registry values are unique", () => {
  const values = Object.values<string>(fixtures);
  expect(values.filter((value, index) => values.indexOf(value) !== index)).toEqual([]);
});
