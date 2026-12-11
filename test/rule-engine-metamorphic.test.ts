import { describe, expect, test } from "bun:test";
import { evaluateRules, evaluateRulesCoarseToFine } from "../src/rule-engine.ts";
import type { RuleContext } from "../src/rule-engine.ts";
import {
  createSignals,
  fingerprintDiagnostics,
  createWorkflowDoc,
} from "./rule-engine-test-helpers.ts";

describe("metamorphic: evaluateRules", () => {
  const signals = createSignals();

  test("repeated call returns same ruleId set for same workflow", async () => {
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
    const r1 = await evaluateRules(workflow, ctx);
    const r2 = await evaluateRules(workflow, ctx);
    const ids1 = r1.map((d) => d.ruleId).sort();
    const ids2 = r2.map((d) => d.ruleId).sort();
    expect(ids2).toEqual(ids1);
    await cleanup();
  });

  test("workflow order does not affect findings", async () => {
    const workflowAYaml = [
      "name: Alpha",
      "on:",
      "  push:",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/setup-node@v4",
      "      - run: npm ci",
    ].join("\n");
    const workflowBYaml = [
      "name: Beta",
      "on:",
      "  push:",
      "jobs:",
      "  lint:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - run: npm run lint",
      "      - run: npx eslint .",
    ].join("\n");

    const firstA = await createWorkflowDoc(workflowAYaml);
    const firstB = await createWorkflowDoc(workflowBYaml);
    const secondA = await createWorkflowDoc(workflowAYaml);
    const secondB = await createWorkflowDoc(workflowBYaml);

    const ctxAB: RuleContext = { repository: signals };
    const ctxBA: RuleContext = { repository: signals };

    const abA = fingerprintDiagnostics(await evaluateRules(firstA.workflow, ctxAB));
    const abB = fingerprintDiagnostics(await evaluateRules(firstB.workflow, ctxAB));

    const baB = fingerprintDiagnostics(await evaluateRules(secondB.workflow, ctxBA));
    const baA = fingerprintDiagnostics(await evaluateRules(secondA.workflow, ctxBA));

    expect(baA).toEqual(abA);
    expect(baB).toEqual(abB);

    await firstA.cleanup();
    await firstB.cleanup();
    await secondA.cleanup();
    await secondB.cleanup();
  });
});

describe("metamorphic: evaluateRulesCoarseToFine", () => {
  const signals = createSignals();

  test("workflow order does not affect ruleId set", async () => {
    const yamlA = [
      "name: Alpha",
      "on:",
      "  push:",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/setup-node@v4",
      "      - run: npm ci",
    ].join("\n");
    const yamlB = [
      "name: Beta",
      "on:",
      "  push:",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/setup-node@v4",
      "      - run: npm ci",
    ].join("\n");
    const docA = await createWorkflowDoc(yamlA);
    const docB = await createWorkflowDoc(yamlB);
    const ctx: RuleContext = { repository: signals };
    const rAB = await evaluateRulesCoarseToFine([docA.workflow, docB.workflow], ctx);
    const rBA = await evaluateRulesCoarseToFine([docB.workflow, docA.workflow], ctx);
    const idsAB = new Set(rAB.map((d) => `${d.ruleId}:${d.location.path}:${d.location.line}`));
    const idsBA = new Set(rBA.map((d) => `${d.ruleId}:${d.location.path}:${d.location.line}`));
    expect(idsBA.size).toBe(idsAB.size);
    for (const key of idsAB) {
      expect(idsBA.has(key)).toBe(true);
    }
    await docA.cleanup();
    await docB.cleanup();
  });

  test("adding duplicate workflow does not change deduped result set", async () => {
    const yaml = [
      "name: Build",
      "on:",
      "  push:",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/setup-node@v4",
      "      - run: npm ci",
    ].join("\n");
    const doc = await createWorkflowDoc(yaml);
    const ctx: RuleContext = { repository: signals };
    const rSingle = await evaluateRulesCoarseToFine([doc.workflow], ctx);
    const rDup = await evaluateRulesCoarseToFine([doc.workflow, doc.workflow], ctx);
    const keysSingle = new Set(rSingle.map((d) => `${d.location.path}:${d.location.line}`));
    const keysDup = new Set(rDup.map((d) => `${d.location.path}:${d.location.line}`));
    expect(keysDup.size).toBe(keysSingle.size);
    for (const key of keysSingle) {
      expect(keysDup.has(key)).toBe(true);
    }
    await doc.cleanup();
  });

  test("adding duplicate workflow does not change deduped result set", async () => {
    const yaml = [
      "name: Build",
      "on:",
      "  push:",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/setup-node@v4",
      "      - run: npm ci",
    ].join("\n");
    const doc = await createWorkflowDoc(yaml);
    const ctx: RuleContext = { repository: signals };
    const rSingle = await evaluateRulesCoarseToFine([doc.workflow], ctx);
    const rDup = await evaluateRulesCoarseToFine([doc.workflow, doc.workflow], ctx);
    const keysSingle = new Set(rSingle.map((d) => `${d.location.path}:${d.location.line}`));
    const keysDup = new Set(rDup.map((d) => `${d.location.path}:${d.location.line}`));
    expect(keysDup.size).toBe(keysSingle.size);
    for (const key of keysSingle) {
      expect(keysDup.has(key)).toBe(true);
    }
    await doc.cleanup();
  });
});
