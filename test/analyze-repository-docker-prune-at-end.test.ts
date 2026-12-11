import { describe, expect, test } from "bun:test";
import { fixtures } from "./fixtures.ts";
import { getWorkflowFocusedFixtureReport } from "./helpers.ts";

const options = { targetPath: ".", topCount: 20, mode: "exploratory" } as const;

describe("unnecessary-docker-prune-at-job-end", () => {
  test("warns when a hosted job ends with a Docker prune", async () => {
    const report = await getWorkflowFocusedFixtureReport(fixtures.dockerPruneAtEndLike, options);

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "unnecessary-docker-prune-at-job-end",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe("warning");
    expect(findings[0]?.message).toContain('Job "build"');
    expect(findings[0]?.message).toContain('"Cleanup"');
  });

  test("stays quiet for pre-build prunes, non-final prunes and self-hosted runners", async () => {
    const report = await getWorkflowFocusedFixtureReport(fixtures.dockerPruneAtEndOk, options);

    expect(
      report.findings.some((finding) => finding.ruleId === "unnecessary-docker-prune-at-job-end"),
    ).toBe(false);
  });
});
