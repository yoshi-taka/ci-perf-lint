import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import { assertRuleTestReport, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const rule = { id: "workflow-input-condition-type", severity: "warning" as const };

async function analyze(files: Record<string, unknown>) {
  const root = await tempDirs.create("apl-input-condition-");
  await writeRepositoryFiles(
    root,
    Object.fromEntries(Object.entries(files).map(([name, value]) => [name, stringify(value)])),
  );
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 100,
    workflowOnly: true,
    mode: "strict",
  });
  assertRuleTestReport(report, rule, "strict");
  return report.findings.filter((finding) => finding.ruleId === rule.id);
}

function callWorkflow(ifText: string, type = "boolean") {
  return {
    on: { workflow_call: { inputs: { flag: { type } } } },
    jobs: {
      test: {
        "runs-on": "ubuntu-latest",
        steps: [{ if: ifText, run: "echo x" }],
      },
    },
  };
}

function dispatchWorkflow(ifText: string) {
  return {
    on: { workflow_dispatch: { inputs: { flag: { type: "boolean" } } } },
    jobs: {
      test: {
        "runs-on": "ubuntu-latest",
        steps: [{ if: ifText, run: "echo x" }],
      },
    },
  };
}

describe(rule.id, () => {
  test("fixture baseline fires once and the type-correct fixture stays silent", async () => {
    const like = await analyzeRepository({
      cwd: fixtures.workflowInputConditionTypeLike,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(like, rule, "strict");
    expect(like.findings.filter((finding) => finding.ruleId === rule.id)).toHaveLength(1);

    const ok = await analyzeRepository({
      cwd: fixtures.workflowInputConditionTypeOk,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(ok, rule, "strict");
    expect(ok.findings.filter((finding) => finding.ruleId === rule.id)).toHaveLength(0);
  });

  test.each(["inputs.flag == 'true'", "inputs.flag != 'false'"])(
    "flags a boolean input compared with a string: %s",
    async (ifText) => {
      expect(await analyze({ ".github/workflows/ci.yml": callWorkflow(ifText) })).toHaveLength(1);
    },
  );

  test("checks every trigger's declared type instead of the first one", async () => {
    const findings = await analyze({
      ".github/workflows/ci.yml": {
        on: {
          workflow_call: { inputs: { flag: { type: "string" } } },
          workflow_dispatch: { inputs: { flag: { type: "boolean" } } },
        },
        jobs: {
          test: {
            "runs-on": "ubuntu-latest",
            steps: [{ if: "inputs.flag == 'true'", run: "echo x" }],
          },
        },
      },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("workflow_dispatch");
  });

  test("detects a workflow_call violation when workflow_dispatch declares another type", async () => {
    const findings = await analyze({
      ".github/workflows/ci.yml": {
        on: {
          workflow_call: { inputs: { flag: { type: "boolean" } } },
          workflow_dispatch: { inputs: { flag: { type: "string" } } },
        },
        jobs: {
          test: {
            "runs-on": "ubuntu-latest",
            steps: [{ if: "inputs.flag == 'true'", run: "echo x" }],
          },
        },
      },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("workflow_call");
  });

  test("does not flag the quoted comparison through github.event.inputs", async () => {
    expect(
      await analyze({
        ".github/workflows/ci.yml": dispatchWorkflow("github.event.inputs.flag != 'true'"),
      }),
    ).toHaveLength(0);
  });

  test.each(["github.event.inputs.flag", "github.event.inputs.flag == true"])(
    "flags a boolean read through github.event.inputs: %s",
    async (ifText) => {
      expect(await analyze({ ".github/workflows/ci.yml": dispatchWorkflow(ifText) })).toHaveLength(
        1,
      );
    },
  );

  test.each([
    ["a bare boolean input", "inputs.flag", "boolean"],
    ["a boolean input compared with a Boolean", "inputs.flag == true", "boolean"],
    ["a string input compared with a string", "inputs.flag == 'true'", "string"],
    ["a bare string input", "inputs.flag", "string"],
    ["a number input compared with a string", "inputs.flag == '1'", "number"],
  ])("does not flag %s", async (_name, ifText, type) => {
    expect(await analyze({ ".github/workflows/ci.yml": callWorkflow(ifText, type) })).toHaveLength(
      0,
    );
  });

  test("consolidates mismatches per job", async () => {
    const workflow = callWorkflow("inputs.flag == 'true'");
    workflow.jobs.test.steps.push({ if: "inputs.flag != 'false'", run: "echo y" });
    const findings = await analyze({ ".github/workflows/ci.yml": workflow });
    expect(findings).toHaveLength(1);
  });
});
