import { describe, expect, test } from "bun:test";
import { fixtures } from "./fixtures.ts";
import { getWorkflowFocusedFixtureReport } from "./helpers.ts";

const options = { targetPath: ".", topCount: 20, mode: "exploratory" } as const;

describe("vcpkg-install-without-binary-cache", () => {
  test("warns for installs without a binary cache and consolidates per job", async () => {
    const report = await getWorkflowFocusedFixtureReport(fixtures.vcpkgNoBinaryCacheLike, options);

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "vcpkg-install-without-binary-cache",
    );

    expect(findings).toHaveLength(2);
    const build = findings.find((finding) => finding.message.includes('Job "build"'));
    expect(build?.severity).toBe("warning");
    expect(build?.message).toContain("steps #2, #3");
    expect(findings.some((finding) => finding.message.includes('Job "cache_after_install"'))).toBe(
      true,
    );
  });

  test("stays quiet when a binary source or an earlier vcpkg cache exists", async () => {
    const report = await getWorkflowFocusedFixtureReport(fixtures.vcpkgNoBinaryCacheOk, options);

    expect(
      report.findings.some((finding) => finding.ruleId === "vcpkg-install-without-binary-cache"),
    ).toBe(false);
  });

  test("recognizes prior GITHUB_ENV writes from PowerShell, bash and composite actions", async () => {
    const report = await getWorkflowFocusedFixtureReport(fixtures.vcpkgGithubEnvCacheOk, options);

    expect(
      report.findings.filter((finding) => finding.ruleId === "vcpkg-install-without-binary-cache"),
    ).toEqual([]);
  });

  test("keeps findings after install, for empty values, and for disabled setup steps", async () => {
    const report = await getWorkflowFocusedFixtureReport(
      fixtures.vcpkgGithubEnvAfterInstallLike,
      options,
    );

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "vcpkg-install-without-binary-cache",
    );
    expect(findings).toHaveLength(3);
    expect(findings.map((finding) => finding.message).join("\n")).toContain(
      'Job "env_after_install"',
    );
    expect(findings.map((finding) => finding.message).join("\n")).toContain('Job "empty_env"');
    expect(findings.map((finding) => finding.message).join("\n")).toContain('Job "disabled_setup"');
  });
});
