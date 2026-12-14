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
const ruleId = "prefer-prek-over-pre-commit";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-prek-");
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
      lint: {
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "actions/checkout@v4" }, ...steps],
      },
    },
  };
}

describe(ruleId, () => {
  test("fixture baseline fires per job and the prek fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.preferPrekOverPreCommitLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(2);

    const ok = await getWorkflowFocusedFixtureReport(fixtures.preferPrekOverPreCommitOk, options);
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test.each([
    ["the action form", { uses: "pre-commit/action@v3" }],
    ["a direct run", { run: "pre-commit run --all-files" }],
    ["uvx", { run: "uvx pre-commit run --all-files" }],
    ["python -m", { run: "python -m pre_commit run --all-files" }],
    ["pipx", { run: "pipx run pre-commit run --all-files" }],
  ])("flags %s", async (_name, step) => {
    const matches = await findings(workflowWithSteps([step]));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
  });

  test.each([
    ["a version check", { run: "pre-commit --version" }],
    ["a maintenance command", { run: "pre-commit autoupdate" }],
    ["a commented command", { run: "# pre-commit run --all-files" }],
    ["an echoed command", { run: 'echo "pre-commit run --all-files"' }],
  ])("does not flag %s", async (_name, step) => {
    expect(await findings(workflowWithSteps([step]))).toHaveLength(0);
  });

  test("does not flag pre-commit when the same job also runs prek", async () => {
    expect(
      await findings(
        workflowWithSteps([{ uses: "pre-commit/action@v3" }, { run: "prek run --all-files" }]),
      ),
    ).toHaveLength(0);
  });

  test("does not let a disabled prek step hide an active pre-commit step", async () => {
    expect(
      await findings(
        workflowWithSteps([
          { uses: "pre-commit/action@v3" },
          { if: "false", run: "prek run --all-files" },
        ]),
      ),
    ).toHaveLength(1);
  });

  test("still flags pre-commit in a job without prek when another job uses prek", async () => {
    const workflow = workflowWithSteps([{ uses: "pre-commit/action@v3" }]);
    (workflow.jobs as Record<string, unknown>).migrated = {
      "runs-on": "ubuntu-latest",
      steps: [{ run: "prek run --all-files" }],
    };
    expect(await findings(workflow)).toHaveLength(1);
  });

  test("emits one diagnostic per job with multiple pre-commit steps", async () => {
    const matches = await findings(
      workflowWithSteps([{ uses: "pre-commit/action@v3" }, { run: "pre-commit run --all-files" }]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("pre-commit/action, pre-commit");
  });

  test("detects pre-commit in non-GitHub CI documents", async () => {
    const root = await tempDirs.create("apl-prek-all-");
    await writeRepositoryFiles(root, {
      ".buildkite/pipeline.yml": stringify({
        steps: [
          { label: "lint", command: "pre-commit run --all-files" },
          { label: "prek", command: "prek run --all-files" },
        ],
      }),
      ".gitlab-ci.yml": stringify({ lint: { script: ["pre-commit run --all-files"] } }),
      ".circleci/config.yml": stringify({
        version: 2.1,
        jobs: {
          lint: {
            docker: [{ image: "cimg/base:stable" }],
            steps: [{ run: "pre-commit run --all-files" }],
          },
        },
      }),
    });

    const report = await analyzeRepository({ cwd: root, ...options });
    expect(report.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(3);
  });
});
