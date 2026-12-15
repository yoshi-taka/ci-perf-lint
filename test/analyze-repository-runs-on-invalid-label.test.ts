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
const ruleId = "runs-on-invalid-label";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-runs-on-invalid-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify(workflow),
  });
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function oneJobWorkflow(job: Record<string, unknown>) {
  return { name: "CI", on: { push: null }, jobs: { test: job } };
}

describe(ruleId, () => {
  test("fixture baseline fires once and the valid-label fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(fixtures.runsOnInvalidLabelLike, options);
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(fixtures.runsOnInvalidLabelOk, options);
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test("flags labels RunsOn does not know", async () => {
    const matches = await findings(
      oneJobWorkflow({
        "runs-on": ["runs-on=${{ github.run_id }}", "self-hosted", "runner=2cpu-linux-x64"],
        steps: [{ uses: "actions/checkout@v4" }],
      }),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain("self-hosted");
  });

  test("flags a repeated label", async () => {
    const matches = await findings(
      oneJobWorkflow({
        "runs-on": "runs-on=${{ github.run_id }}/family=m8/family=c8",
        steps: [{ uses: "actions/checkout@v4" }],
      }),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("repeated");
  });

  test("flags pool combined with fleet", async () => {
    const matches = await findings(
      oneJobWorkflow({
        "runs-on": "runs-on/fleet=linux-small/env=production/pool=small-x64",
        steps: [{ uses: "actions/checkout@v4" }],
      }),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("pool");
  });

  test("does not flag opaque expression entries", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": ["runs-on=${{ github.run_id }}", "${{ matrix.extra }}"],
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
          steps: [{ uses: "actions/checkout@v4" }],
        }),
      ),
    ).toHaveLength(0);
  });
});
