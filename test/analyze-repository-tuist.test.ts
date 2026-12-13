import { describe, expect, test } from "bun:test";
import { fixtures } from "./fixtures.ts";
import { analyzeRepositoryForRule, getWorkflowFocusedFixtureReport } from "./helpers.ts";

const rule = { id: "prefer-tuist-test-over-xcodebuild", severity: "warning" } as const;

const options = (mode: "exploratory" | "strict") =>
  ({ targetPath: ".", topCount: 20, mode }) as const;

describe("prefer-tuist-test-over-xcodebuild", () => {
  test("warns once per job that generates the workspace and runs xcodebuild test", async () => {
    const report = await getWorkflowFocusedFixtureReport(
      fixtures.tuistXcodebuildTestLike,
      options("exploratory"),
    );

    const findings = report.findings.filter((finding) => finding.ruleId === rule.id);

    expect(findings).toHaveLength(1);
    expect(findings.every((finding) => finding.severity === "warning")).toBe(true);
    const commandEvidence = findings.find((finding) =>
      finding.message.includes('Job "command-evidence"'),
    );
    expect(commandEvidence?.message).toContain('"Unit tests"');
    expect(commandEvidence?.message).toContain('"UI tests"');
    expect(findings.some((finding) => finding.message.includes('Job "runner-evidence"'))).toBe(
      false,
    );
  });

  test("requires the tested target to come from a same-job Tuist generation", async () => {
    const report = await analyzeRepositoryForRule(
      { cwd: fixtures.tuistTestTargetEvidenceLike, ...options("strict"), workflowOnly: true },
      rule,
    );

    const findings = report.findings.filter((finding) => finding.ruleId === rule.id);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain('Job "generated-workspace"');
  });

  test("reports the warning in strict mode too", async () => {
    const report = await getWorkflowFocusedFixtureReport(
      fixtures.tuistXcodebuildTestLike,
      options("strict"),
    );

    expect(report.findings.some((finding) => finding.ruleId === rule.id)).toBe(true);
  });

  test("stays quiet when tuist test or test-without-building is used", async () => {
    const report = await analyzeRepositoryForRule(
      { cwd: fixtures.tuistXcodebuildTestOk, ...options("strict"), workflowOnly: true },
      rule,
    );

    expect(report.findings.filter((finding) => finding.ruleId === rule.id)).toEqual([]);
  });

  test("stays quiet without executable Tuist evidence", async () => {
    const report = await analyzeRepositoryForRule(
      { cwd: fixtures.tuistXcodebuildTestNoTuistOk, ...options("strict"), workflowOnly: true },
      rule,
    );

    expect(report.findings.filter((finding) => finding.ruleId === rule.id)).toEqual([]);
  });
});
