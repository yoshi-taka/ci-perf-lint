import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import {
  createTempDirTracker,
  getWorkflowFocusedFixtureReport,
  writeRepositoryFiles,
} from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const options = { targetPath: ".", topCount: 100, mode: "strict" as const };

async function findings(workflow: Record<string, unknown>, ruleId: string) {
  const root = await tempDirs.create("apl-condition-comparison-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify(workflow),
  });
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function workflowWithSteps(steps: Record<string, unknown>[]) {
  return {
    name: "CI",
    on: { push: null, pull_request: null },
    jobs: {
      test: {
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "actions/checkout@v4" }, ...steps],
      },
    },
  };
}

describe("cache-hit-compared-to-false", () => {
  const ruleId = "cache-hit-compared-to-false";

  test("fixture baseline fires once and the correct-comparison fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.cacheHitComparedToFalseLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(fixtures.cacheHitComparedToFalseOk, options);
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test.each([
    ["== false", "steps.cache.outputs.cache-hit == false"],
    ["needs form", "needs.setup.outputs.cache-hit != false"],
  ])("flags %s", async (_name, condition) => {
    const matches = await findings(workflowWithSteps([{ if: condition, run: "echo x" }]), ruleId);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
  });

  test.each([
    "steps.cache.outputs.cache-hit != 'true'",
    "steps.cache.outputs.cache-hit == 'true'",
    "steps.cache.outputs.cache-hit == 'false'",
    'steps.cache.outputs.cache-hit != "false"',
    "steps.cache.outputs.cache-hit == 'False'",
  ])("does not flag %s", async (condition) => {
    expect(
      await findings(workflowWithSteps([{ if: condition, run: "echo x" }]), ruleId),
    ).toHaveLength(0);
  });

  test("checks job-level conditions and consolidates per job", async () => {
    const matches = await findings(
      {
        name: "CI",
        on: { push: null },
        jobs: {
          test: {
            "runs-on": "ubuntu-latest",
            if: "steps.a.outputs.cache-hit == false",
            steps: [
              { if: "steps.b.outputs.cache-hit != 'false'", run: "echo one" },
              { if: "steps.c.outputs.cache-hit == 'false'", run: "echo two" },
            ],
          },
        },
      },
      ruleId,
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("steps.a.outputs.cache-hit");
  });
});

describe("dead step conditions", () => {
  test.each([
    ["if: false", "false"],
    ["cache-hit == false", "steps.cache.outputs.cache-hit == false"],
  ])("cache rules skip a step with %s", async (_name, condition) => {
    const workflow = workflowWithSteps([
      {
        if: condition,
        uses: "actions/cache@v4",
        with: { path: "~/.npm", key: "npm-${{ github.sha }}" },
      },
    ]);
    expect(await findings(workflow, "cache-key-per-run-value")).toHaveLength(0);
    expect(await findings(workflow, "cache-hit-compared-to-false")).toHaveLength(
      condition.includes("cache-hit") ? 1 : 0,
    );
  });

  test("prefer-setup-java-v6 skips a disabled setup step", async () => {
    const setupStep = {
      if: "false",
      uses: "actions/setup-java@v4",
      with: { distribution: "temurin", "java-version": "17", cache: "sbt" },
    };
    expect(await findings(workflowWithSteps([setupStep]), "prefer-setup-java-v6")).toHaveLength(0);

    const { if: _if, ...enabledStep } = setupStep;
    expect(await findings(workflowWithSteps([enabledStep]), "prefer-setup-java-v6")).toHaveLength(
      1,
    );
  });
});

describe("step-output-compared-to-boolean", () => {
  const ruleId = "step-output-compared-to-boolean";

  test("fixture baseline fires once and the typed-comparison fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.stepOutputComparedToBooleanLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(
      fixtures.stepOutputComparedToBooleanOk,
      options,
    );
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test.each([
    ["== true", "steps.filter.outputs.changed == true"],
    ["!= false", "steps.filter.outputs.changed != false"],
    ["mixed-case TRUE", "steps.filter.outputs.changed == TRUE"],
    ["needs form", "needs.changes.outputs.any == true"],
  ])("flags %s", async (_name, condition) => {
    const matches = await findings(workflowWithSteps([{ if: condition, run: "echo x" }]), ruleId);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
  });

  test.each([
    ["quoted string", "steps.filter.outputs.changed == 'true'"],
    ["fromJSON", "fromJSON(steps.meta.outputs.result) == true"],
    ["event payload", "github.event.pull_request.draft == true"],
    ["dispatch input", "inputs.full == true"],
  ])("does not flag %s", async (_name, condition) => {
    expect(
      await findings(workflowWithSteps([{ if: condition, run: "echo x" }]), ruleId),
    ).toHaveLength(0);
  });

  test.each(["== true", "!= true"])("flags cache-hit %s as a type error", async (comparison) => {
    const matches = await findings(
      workflowWithSteps([{ if: `steps.cache.outputs.cache-hit ${comparison}`, run: "echo x" }]),
      ruleId,
    );
    expect(matches).toHaveLength(1);
  });

  test("does not flag quoted cache-hit true", async () => {
    expect(
      await findings(
        workflowWithSteps([{ if: "steps.cache.outputs.cache-hit == 'true'", run: "echo x" }]),
        ruleId,
      ),
    ).toHaveLength(0);
  });

  test("leaves cache-hit false comparisons to the dedicated rule", async () => {
    expect(
      await findings(
        workflowWithSteps([{ if: "steps.cache.outputs.cache-hit == false", run: "echo x" }]),
        ruleId,
      ),
    ).toHaveLength(0);
  });
});
