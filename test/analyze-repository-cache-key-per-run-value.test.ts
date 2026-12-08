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
const ruleId = "cache-key-per-run-value";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-per-run-cache-");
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

function cacheStep(path: string, key: string, withValues: Record<string, unknown> = {}) {
  return { uses: "actions/cache@v4", with: { path, key, ...withValues } };
}

describe(ruleId, () => {
  test("fixture baseline fires once and the stable fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(fixtures.cacheKeyPerRunValueLike, options);
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(fixtures.cacheKeyPerRunValueOk, options);
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test.each([
    ["github.sha", "npm-${{ github.sha }}"],
    ["github.SHA (case-insensitive context)", "npm-${{ github.SHA }}"],
    ["github.run_id", "ccache-${{ github.run_id }}"],
    ["pull request head SHA", "pip-${{ github.event.pull_request.head.sha }}"],
  ])("warns for a dependency cache keyed by %s", async (_name, key) => {
    const matches = await findings(
      workflowWithSteps([cacheStep("~/.npm\n~/.cache/pip\n~/.cache/ccache", key)]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
  });

  test("suggests when restore-keys provide a fallback", async () => {
    const matches = await findings(
      workflowWithSteps([
        cacheStep("~/.npm", "npm-${{ github.sha }}", { "restore-keys": "npm-\n" }),
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("suggestion");
  });

  test("does not flag a non-dependency artifact path", async () => {
    expect(
      await findings(workflowWithSteps([cacheStep("dist", "dist-${{ github.sha }}")])),
    ).toHaveLength(0);
  });

  test("does not flag a stable lockfile key", async () => {
    expect(
      await findings(
        workflowWithSteps([
          cacheStep("~/.npm", "npm-${{ runner.os }}-${{ hashFiles('package-lock.json') }}"),
        ]),
      ),
    ).toHaveLength(0);
  });

  test("emits one warning per job when any offender has no fallback", async () => {
    const matches = await findings(
      workflowWithSteps([
        cacheStep("~/.npm", "npm-${{ github.sha }}"),
        cacheStep("~/.cache/pip", "pip-${{ github.run_id }}", { "restore-keys": "pip-\n" }),
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
  });
});
