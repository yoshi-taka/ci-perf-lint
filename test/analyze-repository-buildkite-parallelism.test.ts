import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createTempDirTracker, memoizedAnalyzeRepository } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(async () => {
  await tempDirs.cleanup();
});

const ruleId = "buildkite-parallelism-without-test-splitting";

async function findings(root: string) {
  const report = await memoizedAnalyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 20,
    mode: "exploratory",
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

async function writePipeline(root: string, lines: string[]) {
  const dir = path.join(root, ".buildkite");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "pipeline.yml"), ["steps:", ...lines].join("\n"));
}

async function pipelineFindings(lines: string[]) {
  const root = await tempDirs.create("apl-bk-parallelism-");
  await writePipeline(root, lines);
  return findings(root);
}

describe(ruleId, () => {
  test("fixture baseline fires once and the split fixture stays silent", async () => {
    expect(await findings(fixtures.buildkiteParallelismWithoutSplitLike)).toHaveLength(1);
    expect(await findings(fixtures.buildkiteParallelismWithoutSplitOk)).toHaveLength(0);
  });

  test("warns when parallelism has no splitter", async () => {
    const matches = await pipelineFindings([
      "  - label: tests",
      "    command: npm test",
      "    parallelism: 4",
    ]);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain("parallelism: 4");
  });

  test.each([
    ["BUILDKITE_PARALLEL_JOB", "command: ./run.sh $BUILDKITE_PARALLEL_JOB"],
    ["BUILDKITE_PARALLEL_JOB_COUNT", "command: pytest --splits $BUILDKITE_PARALLEL_JOB_COUNT"],
    [
      "a jest shard",
      "command: npx jest --shard=$((BUILDKITE_PARALLEL_JOB + 1))/$BUILDKITE_PARALLEL_JOB_COUNT",
    ],
    ["bktec", "command: bktec run"],
  ])("does not flag a command using %s", async (_name, commandLine) => {
    expect(
      await pipelineFindings(["  - label: tests", `    ${commandLine}`, "    parallelism: 4"]),
    ).toHaveLength(0);
  });

  test("does not flag a splitting plugin", async () => {
    expect(
      await pipelineFindings([
        "  - label: tests",
        "    command: npm test",
        "    parallelism: 4",
        "    plugins:",
        "      - knapsack: ~",
      ]),
    ).toHaveLength(0);
  });

  test.each([
    ["parallelism 1", ["  - label: tests", "    command: npm test", "    parallelism: 1"]],
    ["a wait step", ["  - wait", "    parallelism: 4"]],
    [
      "a skipped step",
      ["  - label: tests", "    command: npm test", "    parallelism: 4", "    skip: true"],
    ],
  ])("does not flag %s", async (_name, lines) => {
    expect(await pipelineFindings(lines)).toHaveLength(0);
  });

  test("audits steps inside a group", async () => {
    const matches = await pipelineFindings([
      "  - group: Tests",
      "    steps:",
      "      - label: inner",
      "        command: npm test",
      "        parallelism: 2",
    ]);
    expect(matches).toHaveLength(1);
  });

  test("downgrades a plugin-provided command to a suggestion", async () => {
    const matches = await pipelineFindings([
      "  - label: tests",
      "    parallelism: 4",
      "    plugins:",
      "      - docker-compose#v5.0.0:",
      "          run: app",
    ]);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("suggestion");
  });

  test("downgrades an opaque command to a suggestion", async () => {
    const matches = await pipelineFindings([
      "  - label: tests",
      "    command: ./scripts/test.sh",
      "    parallelism: 4",
    ]);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("suggestion");
    expect(matches[0]?.confidence).toBe("low");
  });
});
