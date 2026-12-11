import { describe, expect, test } from "bun:test";
import { evaluateRules, evaluateRulesCoarseToFine } from "../src/rule-engine.ts";
import type { RuleContext } from "../src/rule-engine.ts";
import { createSignals, createWorkflowDoc } from "./rule-engine-test-helpers.ts";

describe("differential: evaluateRules vs evaluateRulesCoarseToFine", () => {
  const signals = createSignals();

  test("single workflow produces same ruleId set from both entry points", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      [
        "name: Build",
        "on:",
        "  push:",
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: actions/setup-node@v4",
        "      - run: npm ci",
      ].join("\n"),
    );
    const ctx: RuleContext = { repository: signals };
    const rSingle = await evaluateRules(workflow, ctx);
    const rMulti = await evaluateRulesCoarseToFine([workflow], ctx);
    const idsSingle = new Set(
      rSingle.map((d) => `${d.ruleId}:${d.location.path}:${d.location.line}:${d.message}`),
    );
    const idsMulti = new Set(
      rMulti.map((d) => `${d.ruleId}:${d.location.path}:${d.location.line}:${d.message}`),
    );
    expect(idsMulti.size).toBe(idsSingle.size);
    for (const key of idsSingle) {
      expect(idsMulti.has(key)).toBe(true);
    }
    await cleanup();
  });
});

describe("differential: rule filter subset property", () => {
  const signals = createSignals();

  test("filtered results are a subset of unfiltered results by ruleId", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      [
        "name: Build",
        "on:",
        "  push:",
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: actions/setup-node@v4",
        "      - run: npm ci",
      ].join("\n"),
    );
    const ctx: RuleContext = { repository: signals };
    const full = await evaluateRules(workflow, ctx);
    const filtered = await evaluateRules(workflow, ctx, undefined, undefined, (r) =>
      r.meta.id.startsWith("missing-"),
    );
    const fullIds = new Set(full.map((d) => d.ruleId));
    for (const d of filtered) {
      expect(fullIds.has(d.ruleId)).toBe(true);
      expect(d.ruleId.startsWith("missing-")).toBe(true);
    }
    await cleanup();
  });
});
