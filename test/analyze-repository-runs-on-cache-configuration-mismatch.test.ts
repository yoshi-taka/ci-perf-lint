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
const ruleId = "runs-on-cache-configuration-mismatch";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-runs-on-cache-");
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
  test("fixture baseline fires once and the configured fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.runsOnCacheConfigurationMismatchLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(
      fixtures.runsOnCacheConfigurationMismatchOk,
      options,
    );
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test("flags sticky_cache without a sticky disk", async () => {
    const matches = await findings(
      oneJobWorkflow({
        "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64",
        steps: [{ uses: "runs-on/action@v2", with: { sticky_cache: "go" } }],
      }),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("sticky_cache");
  });

  test("accepts sticky_cache with a sticky disk", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64/sticky=build-cache:30gb",
          steps: [{ uses: "runs-on/action@v2", with: { sticky_cache: "go" } }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("flags sticky_cache in a container job", async () => {
    const matches = await findings(
      oneJobWorkflow({
        "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64/sticky=build-cache:30gb",
        container: "node:24",
        steps: [{ uses: "runs-on/action@v2", with: { sticky_cache: "go" } }],
      }),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("container");
  });

  test.each([
    "runs-on=${{ github.run_id }}/runner=${{ inputs.runner }}",
    "runs-on=${{ github.run_id }}/${{ inputs.label }}",
  ])("does not claim sticky= is missing for a runtime-dynamic label: %s", async (runsOn) => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": runsOn,
          steps: [{ uses: "runs-on/action@v2", with: { sticky_cache: "go" } }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("still flags a container job with a runtime-dynamic label", async () => {
    const matches = await findings(
      oneJobWorkflow({
        "runs-on": "runs-on=${{ github.run_id }}/runner=${{ inputs.runner }}",
        container: "node:24",
        steps: [{ uses: "runs-on/action@v2", with: { sticky_cache: "go" } }],
      }),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("container");
    expect(matches[0]?.message).not.toContain("sticky=");
  });

  test("does not flag a custom runner that can define the sticky disk", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}/runner=my-custom-runner",
          steps: [{ uses: "runs-on/action@v2", with: { sticky_cache: "go" } }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("flags a built-in runner preset without a sticky disk", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}/runner=2cpu-linux-x64",
          steps: [{ uses: "runs-on/action@v2", with: { sticky_cache: "go" } }],
        }),
      ),
    ).toHaveLength(1);
  });

  test("does not flag pool jobs", async () => {
    expect(
      await findings(
        oneJobWorkflow({
          "runs-on": "runs-on=${{ github.run_id }}/pool=small-x64",
          steps: [{ uses: "runs-on/action@v2", with: { sticky_cache: "go" } }],
        }),
      ),
    ).toHaveLength(0);
  });
});
