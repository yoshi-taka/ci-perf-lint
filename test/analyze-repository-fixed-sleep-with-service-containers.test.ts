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
const ruleId = "fixed-sleep-with-service-containers";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-service-sleep-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify(workflow),
  });
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function workflowWithSteps(
  steps: Record<string, unknown>[],
  services: Record<string, unknown> | null = {
    postgres: { image: "postgres:17", ports: [5432] },
  },
) {
  return {
    name: "CI",
    on: { push: null, pull_request: null },
    jobs: {
      test: {
        "runs-on": "ubuntu-latest",
        ...(services ? { services } : {}),
        steps: [{ uses: "actions/checkout@v4" }, ...steps],
      },
    },
  };
}

describe(ruleId, () => {
  test("fixture baseline fires once and the readiness fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.fixedSleepWithServiceContainersLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(
      fixtures.fixedSleepWithServiceContainersOk,
      options,
    );
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test("warns for a long fixed sleep", async () => {
    const matches = await findings(workflowWithSteps([{ run: "sleep 45" }]));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain("45s");
  });

  test("suggests for a short fixed sleep", async () => {
    const matches = await findings(workflowWithSteps([{ run: "sleep 5" }]));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("suggestion");
  });

  test.each([
    ["a retry loop", "until pg_isready; do sleep 1; done"],
    ["a sleep below the threshold", "sleep 4"],
  ])("does not flag %s", async (_name, run) => {
    expect(await findings(workflowWithSteps([{ run }]))).toHaveLength(0);
  });

  test("ignores a sleep printed by echo", async () => {
    expect(await findings(workflowWithSteps([{ run: 'echo "sleep 45"' }]))).toHaveLength(0);
  });

  test("ignores a sleep inside a quoted multi-line echo", async () => {
    expect(await findings(workflowWithSteps([{ run: 'echo "start\nsleep 45"' }]))).toHaveLength(0);
  });

  test("keeps a real sleep after an echo command", async () => {
    const matches = await findings(workflowWithSteps([{ run: "echo start && sleep 45" }]));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("45s");
  });

  test("still flags a real sleep after an unrelated closed loop", async () => {
    const matches = await findings(
      workflowWithSteps([{ run: "for i in 1 2; do echo $i; done\nsleep 45" }]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("45s");
  });

  test("does not flag a job without services", async () => {
    expect(await findings(workflowWithSteps([{ run: "sleep 45" }], null))).toHaveLength(0);
  });

  test("does not flag a statically disabled step", async () => {
    expect(await findings(workflowWithSteps([{ if: "false", run: "sleep 45" }]))).toHaveLength(0);
  });

  test("emits one warning per job when sleeps differ", async () => {
    const matches = await findings(workflowWithSteps([{ run: "sleep 5" }, { run: "sleep 45" }]));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain("5s, 45s");
  });
});
