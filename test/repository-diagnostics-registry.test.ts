import { expect, test } from "bun:test";
import { collectGates } from "../src/repository-diagnostics/gate-expr.ts";
import { gateKeys } from "../src/repository-diagnostics/gates.ts";
import { repositoryDiagnosticCollectors } from "../src/repository-diagnostics/index.ts";

const knownGates = new Set<string>(Object.values(gateKeys));

test("repository diagnostic collector ids are unique", () => {
  const ids = repositoryDiagnosticCollectors.map((collector) => collector.id);
  expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
});

test("repository diagnostic collector gates reference known gate keys", () => {
  const unknown: string[] = [];
  for (const collector of repositoryDiagnosticCollectors) {
    const keys: string[] = [];
    if ("gateExpr" in collector && collector.gateExpr) {
      keys.push(...collectGates(collector.gateExpr));
    }
    if ("gates" in collector && collector.gates) {
      keys.push(...(collector.gates as readonly string[]));
    }
    if ("gate" in collector && collector.gate) {
      keys.push(collector.gate);
    }
    for (const key of keys) {
      if (!knownGates.has(key)) {
        unknown.push(`${collector.id}: ${key}`);
      }
    }
  }
  expect(unknown).toEqual([]);
});
