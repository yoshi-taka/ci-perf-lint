#!/usr/bin/env bun
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const fixtureName = process.argv[2];
if (!fixtureName) {
  console.error("Usage: bun run scripts/new-fixture.ts <fixture-name> [registry-key]");
  process.exit(1);
}
if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fixtureName)) {
  console.error(`Fixture name must be kebab-case: ${fixtureName}`);
  process.exit(1);
}

const registryKey =
  process.argv[3] ?? fixtureName.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
const fixtureDir = path.join("test/fixtures", fixtureName);
const fixturesFile = path.join("test", "fixtures.ts");

if (!existsSync(fixtureDir)) {
  mkdirSync(fixtureDir, { recursive: true });
  console.log(
    `Created ${fixtureDir} (empty directories are not tracked by git; add fixture files)`,
  );
}

const lines = readFileSync(fixturesFile, "utf8").split("\n");
if (lines.some((line) => new RegExp(`^\\s*${registryKey}:`).test(line))) {
  console.error(`Registry key already exists in ${fixturesFile}: ${registryKey}`);
  process.exit(1);
}
if (lines.some((line) => line.includes(`"${fixtureName}"`))) {
  console.error(`Fixture already registered in ${fixturesFile}: ${fixtureName}`);
  process.exit(1);
}

const closing = lines.findIndex((line) => line === "} as const;");
if (closing === -1) {
  console.error(`Could not find the fixtureNames object end in ${fixturesFile}`);
  process.exit(1);
}
lines.splice(closing, 0, `  ${registryKey}: "${fixtureName}",`);
writeFileSync(fixturesFile, lines.join("\n"));

console.log(`Registered ${registryKey} -> ${fixtureName} in ${fixturesFile}`);
