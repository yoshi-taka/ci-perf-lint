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

const options = { targetPath: ".", topCount: 100, mode: "exploratory" as const };
const ruleId = "node-modules-cache-with-npm-ci";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-node-modules-cache-");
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

function cacheStep(path: string, extra: Record<string, unknown> = {}) {
  return {
    uses: "actions/cache@v4",
    ...extra,
    with: { path, key: "node-modules-${{ hashFiles('package-lock.json') }}" },
  };
}

describe(ruleId, () => {
  test("fixture baseline fires once and the guarded fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.nodeModulesCacheWithNpmCiLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(fixtures.nodeModulesCacheWithNpmCiOk, options);
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test.each([
    ["actions/cache", { uses: "actions/cache@v4" }],
    ["actions/cache/restore", { uses: "actions/cache/restore@v4" }],
  ])("flags %s of node_modules before npm ci", async (_name, action) => {
    const matches = await findings(
      workflowWithSteps([
        {
          ...action,
          with: { path: "node_modules", key: "node-modules-${{ hashFiles('package-lock.json') }}" },
        },
        { run: "npm ci" },
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
  });

  test("flags a nested node_modules path", async () => {
    const matches = await findings(
      workflowWithSteps([cacheStep("frontend/node_modules"), { run: "npm ci" }]),
    );
    expect(matches).toHaveLength(1);
  });

  test("downgrades to a suggestion when ~/.npm is cached too", async () => {
    const matches = await findings(
      workflowWithSteps([cacheStep("node_modules\n~/.npm"), { run: "npm ci" }]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("suggestion");
    expect(matches[0]?.suggestion).toContain("Drop node_modules");
  });

  test("emits one diagnostic per job with multiple node_modules caches", async () => {
    const matches = await findings(
      workflowWithSteps([
        cacheStep("node_modules"),
        cacheStep("frontend/node_modules"),
        { run: "npm ci" },
      ]),
    );
    expect(matches).toHaveLength(1);
  });

  test.each([
    [
      "a save-only cache",
      { uses: "actions/cache/save@v4", with: { path: "node_modules", key: "k" } },
    ],
    ["npm install", { run: "npm install" }],
  ])("does not flag %s", async (_name, step) => {
    expect(await findings(workflowWithSteps([cacheStep("node_modules"), step]))).toHaveLength(0);
  });

  test("does not flag a cache restored after npm ci", async () => {
    expect(
      await findings(workflowWithSteps([{ run: "npm ci" }, cacheStep("node_modules")])),
    ).toHaveLength(0);
  });

  test("does not flag npm ci guarded by a cache-hit condition", async () => {
    expect(
      await findings(
        workflowWithSteps([
          cacheStep("node_modules", { id: "modules" }),
          { if: "steps.modules.outputs.cache-hit != 'true'", run: "npm ci" },
        ]),
      ),
    ).toHaveLength(0);
  });

  test("does not flag npm ci guarded by a node_modules existence check", async () => {
    expect(
      await findings(
        workflowWithSteps([cacheStep("node_modules"), { run: "[ ! -d node_modules ] && npm ci" }]),
      ),
    ).toHaveLength(0);
  });
});
