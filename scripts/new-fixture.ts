#!/usr/bin/env bun
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const fixtureName = process.argv[2];
if (!fixtureName) {
  console.error("Usage: bun run scripts/new-fixture.ts <fixture-name>");
  process.exit(1);
}
if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fixtureName)) {
  console.error(`Fixture name must be kebab-case: ${fixtureName}`);
  process.exit(1);
}

const fixtureDir = path.join("test/fixtures", fixtureName);
if (!existsSync(fixtureDir)) {
  mkdirSync(fixtureDir, { recursive: true });
  console.log(
    `Created ${fixtureDir} (empty directories are not tracked by git; add fixture files)`,
  );
}

const result = Bun.spawnSync(["bun", "run", path.join(import.meta.dir, "generate-fixtures.ts")], {
  stdout: "inherit",
  stderr: "inherit",
});
if (result.exitCode !== 0) {
  process.exit(result.exitCode ?? 1);
}

const registryKey = fixtureName.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
console.log(`Use fixtures.${registryKey}`);
