#!/usr/bin/env bun
import { readdirSync } from "node:fs";
import path from "node:path";
import { allRules } from "../src/rules/index.ts";

const rulesDir = path.resolve(import.meta.dir, "../src/rules");
const registered = new Set(allRules.map((rule) => rule.meta.id));
const missing: string[] = [];

for (const file of readdirSync(rulesDir).sort()) {
  if (!file.endsWith(".ts") || file === "index.ts" || file === "validate-implied-checks.ts") {
    continue;
  }
  const module = await import(path.join(rulesDir, file));
  for (const value of Object.values(module)) {
    if (
      value !== null &&
      typeof value === "object" &&
      "meta" in value &&
      typeof (value as { meta?: { id?: unknown } }).meta?.id === "string"
    ) {
      const id = (value as { meta: { id: string } }).meta.id;
      if (!registered.has(id)) {
        missing.push(`${file}: ${id}`);
      }
    }
  }
}

if (missing.length > 0) {
  console.error("Rule modules are not registered in src/rules/index.ts:");
  for (const entry of missing) {
    console.error(`  ${entry}`);
  }
  process.exit(1);
}

console.log(`Rule registration OK (${registered.size} rules).`);
