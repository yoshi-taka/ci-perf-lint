import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { aggregateFindingsWithMembers, renderReport } from "../src/reporters.ts";
import { buildAiHandoff } from "../src/ai-handoff.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import type { OutputFormat } from "../src/types.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

test("135 workspace findings stay grouped, with bounded paths and lossless detail output", async () => {
  const root = await dirs.create("apl-workspace-summary-");
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ workspaces: ["examples/*"] }),
  };
  for (let index = 0; index < 135; index++) {
    files[`examples/app-${String(index).padStart(3, "0")}/package.json`] = JSON.stringify({
      devDependencies: { eslint: "9.40.0" },
      scripts: { lint: "eslint ." },
    });
  }
  files["examples/old/package.json"] = JSON.stringify({
    devDependencies: { eslint: "9.20.0" },
    scripts: { lint: "eslint ." },
  });
  await writeRepositoryFiles(root, files);
  const analyzed = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  const findings = analyzed.findings.filter((f) => f.ruleId === "prefer-eslint-concurrency");
  const { aggregatedFindings, memberFindings } = aggregateFindingsWithMembers(findings);
  const report = {
    ...analyzed,
    findings,
    topFindings: findings.slice(0, 5),
    topAggregatedFindings: aggregatedFindings,
    fixFirst: aggregatedFindings.map((f) => f.suggestion),
    aiHandoff: buildAiHandoff(aggregatedFindings),
  };
  expect(findings).toHaveLength(136);
  // Upgrading an old ESLint and enabling a flag on a current one are distinct fixes.
  expect(aggregatedFindings).toHaveLength(2);
  const largeGroup = aggregatedFindings.find((f) => f.locations.length === 135)!;
  expect(largeGroup.messages).toHaveLength(135);
  expect(memberFindings.flat()).toHaveLength(136);
  const firstPath = largeGroup.locations[0]!;
  const hiddenPath = largeGroup.locations[134]!;

  for (const format of ["text", "markdown", "handoff"] satisfies OutputFormat[]) {
    const summary = renderReport(report, format);
    expect(summary).toContain("affects 135 packages");
    expect(summary).toContain(firstPath);
    expect(summary).toContain("+130 more");
    expect(summary).not.toContain(hiddenPath);
    expect(summary).toContain("--findings-only");
    expect(summary).toContain("--show-all-locations");

    const expanded = renderReport(report, format, { showAllLocations: true });
    expect(expanded).toContain(hiddenPath);
    const details = renderReport(report, format, { findingsOnly: true });
    for (const finding of findings) {
      expect(details).toContain(finding.message);
    }
  }

  const json = JSON.parse(renderReport(report, "json"));
  expect(json.findings).toHaveLength(136);
  expect(
    json.topAggregatedFindings.find((f: { locations: string[] }) => f.locations.length === 135),
  ).toBeDefined();
  const flatJson = JSON.parse(renderReport(report, "json", { findingsOnly: true }));
  expect(flatJson).toHaveLength(136);
  expect(flatJson.map((f: { location: unknown }) => f.location)).toEqual(
    findings.map((f) => f.location),
  );

  // Mixed group: one workflow finding with the same remediation key joins
  // the 135 package.json findings; the summary still counts packages by
  // manifest while naming the workflow/source location separately.
  const template = findings.find((f) => f.suggestion === largeGroup.suggestion)!;
  const workflowFinding = {
    ...template,
    scope: "workflow" as const,
    workflow: ".github/workflows/ci.yml",
    location: { path: ".github/workflows/ci.yml", line: 3, column: 3 },
    message: "Workflow runs ESLint without multithread linting in 1 step.",
  };
  const mixedFindings = [...findings, workflowFinding];
  const mixedAggregated = aggregateFindingsWithMembers(mixedFindings);
  const mixedGroup = mixedAggregated.aggregatedFindings.find((f) => f.locations.length === 136);
  expect(mixedGroup).toBeDefined();
  const mixedReport = {
    ...report,
    findings: mixedFindings,
    topFindings: mixedFindings.slice(0, 5),
    topAggregatedFindings: mixedAggregated.aggregatedFindings,
    fixFirst: mixedAggregated.aggregatedFindings.map((f) => f.suggestion),
    aiHandoff: buildAiHandoff(mixedAggregated.aggregatedFindings),
  };
  expect(mixedReport.aiHandoff.join("\n")).toContain("135 packages");
  expect(mixedReport.aiHandoff.join("\n")).toContain("1 workflow/source location");

  for (const format of ["text", "markdown", "handoff"] satisfies OutputFormat[]) {
    const summary = renderReport(mixedReport, format);
    expect(summary).toContain("affects 135 packages");
    expect(summary).toContain("1 workflow/source location");
    expect(summary).toContain("+131 more");
    expect(summary).not.toContain(hiddenPath);
    expect(summary).toContain("Affected locations:");
    expect(summary).toContain("--findings-only");
    expect(summary).toContain("--show-all-locations");

    const expanded = renderReport(mixedReport, format, { showAllLocations: true });
    expect(expanded).toContain(hiddenPath);
    expect(expanded).toContain(".github/workflows/ci.yml");

    const details = renderReport(mixedReport, format, { findingsOnly: true });
    expect(details).toContain(workflowFinding.message);
    for (const finding of findings) {
      expect(details).toContain(finding.message);
    }
  }

  const mixedFlatJson = JSON.parse(renderReport(mixedReport, "json", { findingsOnly: true }));
  expect(mixedFlatJson).toHaveLength(137);
  expect(mixedFlatJson.map((f: { location: unknown }) => f.location)).toEqual(
    mixedFindings.map((f) => f.location),
  );
});
