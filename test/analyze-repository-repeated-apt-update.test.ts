import { describe, expect, test } from "bun:test";
import { fixtures } from "./fixtures.ts";
import { getWorkflowFocusedFixtureReport } from "./helpers.ts";

const options = { targetPath: ".", topCount: 20, mode: "exploratory" } as const;

describe("repeated-apt-get-update-in-same-job", () => {
  test("warns when a job updates apt indexes twice", async () => {
    const report = await getWorkflowFocusedFixtureReport(fixtures.aptUpdateRepeatedLike, options);

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "repeated-apt-get-update-in-same-job",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe("warning");
    expect(findings[0]?.message).toContain('Job "build"');
    expect(findings[0]?.message).toContain("2 times");
    expect(findings[0]?.message).toContain("steps #2, #4");
  });

  test("stays quiet for source changes, retries, single updates and disabled steps", async () => {
    const report = await getWorkflowFocusedFixtureReport(fixtures.aptUpdateRepeatedOk, options);

    expect(
      report.findings.some((finding) => finding.ruleId === "repeated-apt-get-update-in-same-job"),
    ).toBe(false);
  });
});
