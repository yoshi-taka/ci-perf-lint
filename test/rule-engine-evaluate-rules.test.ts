import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { evaluateRules } from "../src/rule-engine.ts";
import type { RuleContext, AnyRuleModule } from "../src/rule-engine.ts";
import type { AnalysisWarning } from "../src/types.ts";
import { SingularityTracker } from "../src/rules/shared/singularity.ts";
import { getDiagnosticTransformMetadata } from "../src/rules/shared/diagnostic-transform.ts";
import { preferNodeRunOverNpmRunRule } from "../src/rules/prefer-node-run-over-npm-run.ts";
import { preferBuildxBakeForMultipleImagesRule } from "../src/rules/prefer-buildx-bake-for-multiple-images.ts";
import { missingConcurrencyRule } from "../src/rules/missing-concurrency.ts";
import { createSignals, createWorkflowDoc } from "./rule-engine-test-helpers.ts";

describe("evaluateRules", () => {
  test("prefer-node-run-over-npm-run precheck is source-only", () => {
    expect(
      preferNodeRunOverNpmRunRule.meta.precheck({ source: "steps:\n  - run: npm run build\n" }),
    ).toBe(1);
    expect(
      preferNodeRunOverNpmRunRule.meta.precheck({ source: "steps:\n  - run: echo hello\n" }),
    ).toBe(0);
  });

  test("prefer-buildx-bake-for-multiple-images accepts structured builds without a raw-source precheck", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      "on: push\njobs:\n  images:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: docker/build-push-action@v6\n      - uses: docker/build-push-action@v6\n",
    );
    try {
      expect("precheck" in preferBuildxBakeForMultipleImagesRule.meta).toBe(false);
      expect(
        preferBuildxBakeForMultipleImagesRule.check(workflow, { repository: createSignals() }),
      ).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  test("returns diagnostics for a valid workflow", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      "name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hello\n",
    );
    const context: RuleContext = { repository: createSignals() };
    const result = await evaluateRules(workflow, context);
    expect(Array.isArray(result)).toBe(true);
    for (const d of result) {
      expect(typeof d.ruleId).toBe("string");
      expect(["error", "warning", "suggestion"]).toContain(d.severity);
      expect(typeof d.message).toBe("string");
      expect(typeof d.workflow).toBe("string");
      expect(d.location).toHaveProperty("path");
    }
    await cleanup();
  });

  test("accepts warnings parameter without error", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      "name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hello\n",
    );
    const context: RuleContext = { repository: createSignals() };
    const warnings: AnalysisWarning[] = [];
    const result = await evaluateRules(workflow, context, warnings);
    expect(Array.isArray(result)).toBe(true);
    expect(Array.isArray(warnings)).toBe(true);
    await cleanup();
  });

  test("produces deterministic results for same input", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      "name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hello\n",
    );
    const context: RuleContext = { repository: createSignals() };
    const r1 = await evaluateRules(workflow, context);
    const r2 = await evaluateRules(workflow, context);
    expect(r1.length).toBe(r2.length);
    await cleanup();
  });

  test("handles workflow with empty jobs array", async () => {
    const { workflow, cleanup } = await createWorkflowDoc("name: empty\non: push\njobs: {}\n");
    const context: RuleContext = { repository: createSignals() };
    const result = await evaluateRules(workflow, context);
    expect(Array.isArray(result)).toBe(true);
    await cleanup();
  });

  test("missing dependency cache findings include every eligible job", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      [
        "name: CI",
        "on: push",
        "jobs:",
        ...[1, 2, 3, 4, 5].flatMap((i) => [
          `  job${i}:`,
          "    runs-on: ubuntu-latest",
          "    steps:",
          "      - uses: actions/setup-node@v4",
          "      - run: npm ci",
        ]),
      ].join("\n"),
    );
    const context: RuleContext = { repository: createSignals() };
    const result = await evaluateRules(workflow, context);
    const missingCacheCount = result.filter((d) => d.ruleId === "missing-dependency-cache").length;
    expect(missingCacheCount).toBe(5);
    await cleanup();
  });

  test("findingCounts accumulates across evaluateRules calls", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      "name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/setup-node@v4\n      - run: npm ci\n",
    );
    const findingCounts = new Map<string, number>();
    const context: RuleContext = { repository: createSignals() };
    await evaluateRules(workflow, context, undefined, findingCounts);
    const firstTotal = [...findingCounts.values()].reduce((a, b) => a + b, 0);
    await evaluateRules(workflow, context, undefined, findingCounts);
    const secondTotal = [...findingCounts.values()].reduce((a, b) => a + b, 0);
    expect(secondTotal).toBeGreaterThanOrEqual(firstTotal);
    await cleanup();
  });

  test("ruleFilter restricts which rules run", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      "name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm ci\n      - run: npx eslint .\n",
    );
    const context: RuleContext = { repository: createSignals() };
    const result = await evaluateRules(workflow, context, undefined, undefined, (rule) =>
      rule.meta.id.startsWith("missing-"),
    );
    for (const d of result) {
      expect(d.ruleId.startsWith("missing-")).toBe(true);
    }
    await cleanup();
  });

  test("ruleFilter excluding all rules returns empty", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      "name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hello\n",
    );
    const context: RuleContext = { repository: createSignals() };
    const result = await evaluateRules(workflow, context, undefined, undefined, () => false);
    expect(result).toEqual([]);
    await cleanup();
  });

  test("matchesFeatureMask: skips rules when required workflowFacts absent", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      [
        "name: Report",
        "on:",
        "  push:",
        "jobs:",
        "  status:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - run: echo hello",
      ].join("\n"),
    );
    const context: RuleContext = { repository: createSignals() };
    const result = await evaluateRules(workflow, context);
    expect(result.some((d) => d.ruleId === "missing-concurrency")).toBe(false);
    await cleanup();
  });

  test("matchesFeatureMask: evaluates rules when required workflowFacts match", async () => {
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
    const context: RuleContext = { repository: createSignals() };
    const result = await evaluateRules(workflow, context);
    expect(result.some((d) => d.ruleId === "missing-concurrency")).toBe(true);
    await cleanup();
  });

  test("missing-concurrency carries tagged transform metadata", async () => {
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
    const context: RuleContext = { repository: createSignals() };
    const result = await evaluateRules(workflow, context);
    const finding = result.find((d) => d.ruleId === "missing-concurrency");

    expect(getDiagnosticTransformMetadata(finding!)).toEqual({
      axes: ["why", "score", "why", "aiHandoff"],
      labels: ["repo-precedent > consensus > stacked-diff"],
    });
    await cleanup();
  });

  test("nodeTypes: skips rule when workflow lacks matching node kind", async () => {
    const { workflow, cleanup } = await createWorkflowDoc(
      [
        "name: Build",
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: actions/setup-node@v4",
        "      - run: npm ci",
      ].join("\n"),
    );
    const tracker = new SingularityTracker();
    const warnings: AnalysisWarning[] = [];
    const context: RuleContext = { repository: createSignals(), singularities: tracker };
    const result = await evaluateRules(workflow, context, warnings);
    expect(result.some((d) => d.ruleId === "missing-concurrency")).toBe(false);
    await cleanup();
  });

  test("skips quarantined rules via SingularityTracker", async () => {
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
    const tracker = new SingularityTracker();
    tracker.record({
      class: "essential",
      ruleId: "missing-concurrency",
      message: "test quarantine",
    });
    const context: RuleContext = { repository: createSignals(), singularities: tracker };
    const result = await evaluateRules(workflow, context);
    expect(result.some((d) => d.ruleId === "missing-concurrency")).toBe(false);
    expect(result.some((d) => d.ruleId === "missing-dependency-cache")).toBe(true);
    await cleanup();
  });

  describe("error handling (catch block)", () => {
    let originalCheck: AnyRuleModule["check"];

    beforeEach(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      originalCheck = missingConcurrencyRule.check;
      (missingConcurrencyRule as { check: AnyRuleModule["check"] }).check = (() => {
        throw new Error("deliberate test error");
      }) as never;
    });

    afterEach(() => {
      (missingConcurrencyRule as { check: AnyRuleModule["check"] }).check = originalCheck;
    });

    test("records singularity and warning when a rule throws", async () => {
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
      const tracker = new SingularityTracker();
      const warnings: AnalysisWarning[] = [];
      const context: RuleContext = { repository: createSignals(), singularities: tracker };
      const result = await evaluateRules(workflow, context, warnings);
      expect(tracker.failures.length).toBeGreaterThan(0);
      expect(tracker.failures.some((f) => f.ruleId === "missing-concurrency")).toBe(true);
      expect(warnings.some((w) => w.message.includes("missing-concurrency"))).toBe(true);
      expect(Array.isArray(result)).toBe(true);
      await cleanup();
    });

    test("still returns valid diagnostics from other rules despite one throwing", async () => {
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
      const context: RuleContext = { repository: createSignals() };
      const result = await evaluateRules(workflow, context);
      expect(result.some((d) => d.ruleId === "missing-dependency-cache")).toBe(true);
      expect(result.every((d) => typeof d.ruleId === "string")).toBe(true);
      await cleanup();
    });
  });
});
