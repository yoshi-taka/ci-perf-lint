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
const ruleId = "matrix-shard-denominator-mismatch";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-shard-matrix-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify(workflow),
  });
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function workflowWithRun(matrix: Record<string, unknown>, run: string) {
  return {
    name: "CI",
    on: { push: null, pull_request: null },
    jobs: {
      test: {
        "runs-on": "ubuntu-latest",
        strategy: { matrix },
        steps: [{ uses: "actions/checkout@v4" }, { run }],
      },
    },
  };
}

describe(ruleId, () => {
  test("fixture baseline fires once and the aligned fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.matrixShardDenominatorMismatchLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(
      fixtures.matrixShardDenominatorMismatchOk,
      options,
    );
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test("flags a Jest shard denominator larger than the matrix", async () => {
    const matches = await findings(
      workflowWithRun({ shard: [1, 2, 3] }, "npx jest --shard=${{ matrix.shard }}/4"),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain('"shard" has 3 values');
  });

  test.each([
    ["splits before group", "pytest --splits 4 --group ${{ matrix.group }}"],
    ["group before splits", "pytest --group ${{ matrix.group }} --splits 4"],
  ])("flags pytest-split with %s", async (_name, run) => {
    const matches = await findings(workflowWithRun({ group: [1, 2, 3] }, run));
    expect(matches).toHaveLength(1);
  });

  test("counts include entries in the shard axis", async () => {
    const matrix = { shard: [1, 2], include: [{ shard: 3 }] };
    expect(
      await findings(workflowWithRun(matrix, "npx jest --shard=${{ matrix.shard }}/3")),
    ).toHaveLength(0);
    expect(
      await findings(workflowWithRun(matrix, "npx jest --shard=${{ matrix.shard }}/2")),
    ).toHaveLength(1);
  });

  test("keeps a real shard command after an echo", async () => {
    const matches = await findings(
      workflowWithRun({ shard: [1, 2, 3] }, "echo start && npx jest --shard=${{ matrix.shard }}/4"),
    );
    expect(matches).toHaveLength(1);
  });

  test("handles a case-variant Matrix context", async () => {
    const matches = await findings(
      workflowWithRun({ shard: [1, 2, 3] }, "npx jest --shard=${{ Matrix.SHARD }}/4"),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain('"shard" has 3 values');
  });

  test.each([
    [
      "a dynamic denominator",
      { shard: [1, 2, 3] },
      "npx jest --shard=${{ matrix.shard }}/${{ strategy.job-total }}",
    ],
    [
      "a dynamic matrix",
      { shard: "${{ fromJSON(needs.plan.outputs.shards) }}" },
      "npx jest --shard=${{ matrix.shard }}/4",
    ],
    ["a commented command", { shard: [1, 2, 3] }, "# npx jest --shard=${{ matrix.shard }}/4"],
    ["an echoed command", { shard: [1, 2, 3] }, 'echo "npx jest --shard=${{ matrix.shard }}/4"'],
  ])("does not flag %s", async (_name, matrix, run) => {
    expect(await findings(workflowWithRun(matrix, run))).toHaveLength(0);
  });

  test("emits one diagnostic per job with multiple mismatches", async () => {
    const matches = await findings({
      name: "CI",
      on: { push: null },
      jobs: {
        test: {
          "runs-on": "ubuntu-latest",
          strategy: { matrix: { shard: [1, 2, 3], group: [1, 2] } },
          steps: [
            { run: "npx jest --shard=${{ matrix.shard }}/4" },
            { run: "pytest --splits 3 --group ${{ matrix.group }}" },
          ],
        },
      },
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain('"shard"');
    expect(matches[0]?.message).toContain('"group"');
  });
});
