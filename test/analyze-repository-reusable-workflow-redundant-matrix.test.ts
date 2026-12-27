import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import { assertRuleTestReport, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const rule = { id: "reusable-workflow-redundant-matrix", severity: "warning" as const };

async function analyze(files: Record<string, unknown>) {
  const root = await tempDirs.create("apl-reusable-matrix-");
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
  return report;
}

function callee() {
  return {
    on: {
      workflow_call: {
        inputs: { node: { type: "string" } },
        secrets: { token: { required: false } },
      },
    },
    jobs: {
      run: { "runs-on": "ubuntu-latest", steps: [{ run: "echo hi" }] },
    },
  };
}

function workflowFiles(job: Record<string, unknown>) {
  return {
    ".github/workflows/ci.yml": { on: { push: {} }, jobs: { test: job } },
    ".github/workflows/test.yml": callee(),
  };
}

function findingsOf(report: Awaited<ReturnType<typeof analyze>>) {
  return report.findings.filter((finding) => finding.ruleId === rule.id);
}

describe(rule.id, () => {
  test("fixture baseline fires once and the varied fixture stays silent", async () => {
    const like = await analyzeRepository({
      cwd: fixtures.reusableWorkflowRedundantMatrixLike,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(like, rule, "strict");
    expect(like.findings.filter((finding) => finding.ruleId === rule.id)).toHaveLength(1);

    const ok = await analyzeRepository({
      cwd: fixtures.reusableWorkflowRedundantMatrixOk,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(ok, rule, "strict");
    expect(ok.findings.filter((finding) => finding.ruleId === rule.id)).toHaveLength(0);
  });

  test("flags a matrix call whose inputs never use the matrix", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: { matrix: { node: [20, 22] } },
        uses: "./.github/workflows/test.yml",
        with: { node: "20" },
      }),
    );
    const findings = findingsOf(report);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("2 matrix legs");
  });

  test.each([
    ["with", { with: { node: "${{ matrix.node }}" } }],
    ["with bracket notation", { with: { node: "${{ matrix['node'] }}" } }],
    ["with the whole matrix", { with: { cell: "${{ toJSON(matrix) }}" } }],
    ["secrets", { secrets: { token: "${{ matrix.node }}" } }],
    ["if", { if: "matrix.node == 20" }],
  ])("does not flag when %s references the matrix", async (_name, extra) => {
    const report = await analyze(
      workflowFiles({
        strategy: { matrix: { node: [20, 22] } },
        uses: "./.github/workflows/test.yml",
        ...extra,
      }),
    );
    expect(findingsOf(report)).toHaveLength(0);
  });

  test("still flags a literal string that merely contains 'matrix'", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: { matrix: { node: [20, 22] } },
        uses: "./.github/workflows/test.yml",
        with: { label: "matrix" },
      }),
    );
    expect(findingsOf(report)).toHaveLength(1);
  });

  test("does not flag a matrix that exists to repeat the call", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: { matrix: { "run-count": [1, 2, 3] } },
        uses: "./.github/workflows/test.yml",
      }),
    );
    expect(findingsOf(report)).toHaveLength(0);
  });

  test("does not flag when exclude leaves a single leg", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: {
          matrix: {
            os: ["ubuntu-latest", "windows-latest"],
            exclude: [{ os: "windows-latest" }],
          },
        },
        uses: "./.github/workflows/test.yml",
      }),
    );
    expect(findingsOf(report)).toHaveLength(0);
  });

  test("flags when exclude still leaves multiple legs", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: {
          matrix: {
            os: ["ubuntu-latest", "windows-latest"],
            node: [18, 20],
            exclude: [{ os: "windows-latest" }],
          },
        },
        uses: "./.github/workflows/test.yml",
      }),
    );
    const findings = findingsOf(report);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("2 matrix legs");
  });

  test("does not flag an include-only single-leg matrix", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: { matrix: { include: [{ node: 20 }] } },
        uses: "./.github/workflows/test.yml",
      }),
    );
    expect(findingsOf(report)).toHaveLength(0);
  });

  test("does not flag a single-value literal matrix", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: { matrix: { node: [20] } },
        uses: "./.github/workflows/test.yml",
      }),
    );
    expect(findingsOf(report)).toHaveLength(0);
  });

  test("flags an include-only matrix with multiple entries", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: {
          matrix: { include: [{ node: 20 }, { os: "ubuntu-latest" }] },
        },
        uses: "./.github/workflows/test.yml",
      }),
    );
    const findings = findingsOf(report);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("2 matrix legs");
  });

  test("flags object-valued matrix axes", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: {
          matrix: {
            target: [
              { name: "api", shard: 1 },
              { name: "web", shard: 2 },
            ],
          },
        },
        uses: "./.github/workflows/test.yml",
      }),
    );
    const findings = findingsOf(report);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("2 matrix legs");
  });

  test("flags a fromJSON axis expression", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: {
          matrix: { shard: "${{ fromJSON(needs.plan.outputs.shards) }}" },
        },
        uses: "./.github/workflows/test.yml",
      }),
    );
    expect(findingsOf(report)).toHaveLength(1);
  });

  test("flags a dynamic matrix with no matrix references", async () => {
    const report = await analyze(
      workflowFiles({
        strategy: { matrix: "${{ fromJSON(needs.plan.outputs.matrix) }}" },
        uses: "./.github/workflows/test.yml",
      }),
    );
    expect(findingsOf(report)).toHaveLength(1);
  });

  test("ignores remote reusable calls", async () => {
    const report = await analyze({
      ".github/workflows/ci.yml": {
        on: { push: {} },
        jobs: {
          test: {
            strategy: { matrix: { node: [20, 22] } },
            uses: "owner/repo/.github/workflows/test.yml@v1",
          },
        },
      },
    });
    expect(findingsOf(report)).toHaveLength(0);
  });
});
