import { describe, expect, test } from "bun:test";
import { fixtures } from "./fixtures.ts";
import { getWorkflowFocusedFixtureReport } from "./helpers.ts";

const options = (mode: "exploratory" | "strict") =>
  ({ targetPath: ".", topCount: 20, mode }) as const;

describe("consider-nodiscard-for-heavy-deletion", () => {
  test("suggests disabling discard before large deletions on hosted Ubuntu", async () => {
    const report = await getWorkflowFocusedFixtureReport(
      fixtures.nodiscardHeavyDeletionLike,
      options("exploratory"),
    );

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "consider-nodiscard-for-heavy-deletion",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe("suggestion");
    expect(findings[0]?.message).toContain('Job "build"');
    expect(findings[0]?.message).toContain("steps #2, #3");
  });

  test("keeps suggestion findings out of strict mode", async () => {
    const report = await getWorkflowFocusedFixtureReport(
      fixtures.nodiscardHeavyDeletionLike,
      options("strict"),
    );

    expect(
      report.findings.some((finding) => finding.ruleId === "consider-nodiscard-for-heavy-deletion"),
    ).toBe(false);
  });

  test("stays quiet when nodiscard is configured or the deletion is small", async () => {
    const report = await getWorkflowFocusedFixtureReport(
      fixtures.nodiscardHeavyDeletionOk,
      options("exploratory"),
    );

    expect(
      report.findings.some((finding) => finding.ruleId === "consider-nodiscard-for-heavy-deletion"),
    ).toBe(false);
  });
});
