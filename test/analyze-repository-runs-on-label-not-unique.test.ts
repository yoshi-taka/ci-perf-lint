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
const ruleId = "runs-on-label-not-unique";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-runs-on-label-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify(workflow),
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 100,
    mode: "strict",
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function oneJobWorkflow(job: Record<string, unknown>) {
  return { name: "CI", on: { push: null }, jobs: { test: job } };
}

describe(ruleId, () => {
  test("fixture baseline fires once and the unique-label fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(fixtures.runsOnLabelNotUniqueLike, options);
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(fixtures.runsOnLabelNotUniqueOk, options);
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test("flags a matrix whose entries share one RunsOn label", async () => {
    const matches = await findings(
      oneJobWorkflow({
        "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64",
        strategy: { matrix: { shard: ["api", "web"] } },
        steps: [{ uses: "actions/checkout@v4" }],
      }),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain('Job "test"');
  });

  test("accepts a matrix value or strategy.job-index in the label", async () => {
    for (const runsOn of [
      "runs-on=${{ github.run_id }}-${{ matrix.shard }}/runner=2cpu-linux-x64",
      "runs-on=${{ github.run_id }}-${{ strategy.job-index }}/runner=2cpu-linux-x64",
    ]) {
      expect(
        await findings(
          oneJobWorkflow({
            "runs-on": runsOn,
            strategy: { matrix: { shard: ["api", "web"] } },
            steps: [{ uses: "actions/checkout@v4" }],
          }),
        ),
      ).toHaveLength(0);
    }
  });

  test("accepts bracket matrix syntax in the label", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}-${{ matrix['shard'] }}/runner=2cpu-linux-x64",
          strategy: { matrix: { shard: ["api", "web"] } },
          steps: [{ uses: "actions/checkout@v4" }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("does not flag a matrix with a single combination", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64",
          strategy: { matrix: { shard: ["api"] } },
          steps: [{ uses: "actions/checkout@v4" }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("does not flag a single-leg include-only matrix", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64",
          strategy: { matrix: { include: [{ shard: "api" }] } },
          steps: [{ uses: "actions/checkout@v4" }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("flags a multi-leg include-only matrix", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64",
          strategy: {
            matrix: { include: [{ shard: "api" }, { os: "ubuntu-latest" }] },
          },
          steps: [{ uses: "actions/checkout@v4" }],
        }),
      ),
    ).toHaveLength(1);
  });

  test("does not flag max-parallel: 1", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64",
          strategy: { "max-parallel": 1, matrix: { shard: ["api", "web"] } },
          steps: [{ uses: "actions/checkout@v4" }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("does not flag Fleet labels", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on/fleet=linux-small/env=production",
          strategy: { matrix: { shard: ["api", "web"] } },
          steps: [{ uses: "actions/checkout@v4" }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("does not flag non-RunsOn runners", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "ubuntu-latest",
          strategy: { matrix: { shard: ["api", "web"] } },
          steps: [{ uses: "actions/checkout@v4" }],
        }),
      ),
    ).toHaveLength(0);
  });
});
