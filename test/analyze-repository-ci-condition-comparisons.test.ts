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
    ["== 'false'", "steps.cache.outputs.cache-hit == 'false'"],
    ['!= "false"', 'steps.cache.outputs.cache-hit != "false"'],
    ["== false", "steps.cache.outputs.cache-hit == false"],
    ["needs form", "needs.setup.outputs.cache-hit != false"],
  ])("flags %s", async (_name, condition) => {
    const matches = await findings(workflowWithSteps([{ if: condition, run: "echo x" }]), ruleId);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
  });

  test.each(["steps.cache.outputs.cache-hit != 'true'", "steps.cache.outputs.cache-hit == 'true'"])(
    "does not flag %s",
    async (condition) => {
      expect(
        await findings(workflowWithSteps([{ if: condition, run: "echo x" }]), ruleId),
      ).toHaveLength(0);
    },
  );

  test("checks job-level conditions and consolidates per job", async () => {
    const matches = await findings(
      {
        name: "CI",
        on: { push: null },
        jobs: {
          test: {
            "runs-on": "ubuntu-latest",
            if: "steps.a.outputs.cache-hit == 'false'",
            steps: [
              { if: "steps.b.outputs.cache-hit != 'false'", run: "echo one" },
              { if: "steps.c.outputs.cache-hit == false", run: "echo two" },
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

  test("leaves cache-hit comparisons to the dedicated rule", async () => {
    expect(
      await findings(
        workflowWithSteps([{ if: "steps.cache.outputs.cache-hit == true", run: "echo x" }]),
        ruleId,
      ),
    ).toHaveLength(0);
  });
});
