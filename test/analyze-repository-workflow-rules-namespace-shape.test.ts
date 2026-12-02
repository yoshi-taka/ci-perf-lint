import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import type { Diagnostic, ReportData } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ruleId = "namespace-unbalanced-runner-shape";

async function reportForFixture(fixture: string): Promise<ReportData> {
  return analyzeRepositoryForRule(
    { cwd: fixture, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
}

async function scan(
  runsOn: unknown,
  extraSteps: readonly Record<string, unknown>[] = [],
): Promise<Diagnostic[]> {
  const cwd = await tempDirs.create("apl-namespace-shape-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace shape",
      on: "push",
      jobs: { build: { "runs-on": runsOn, steps: [{ run: "echo build" }, ...extraSteps] } },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test("fixture flags four unbalanced shapes once each", async () => {
  const report = await reportForFixture(fixtures.namespaceUnbalancedRunnerShapeLike);
  const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
  expect(findings).toHaveLength(4);
  expect(findings[0]).toMatchObject({ severity: "suggestion", confidence: "high" });
  expect(findings[0]?.message).toContain('Job "memory-heavy"');
  expect(findings[0]?.suggestion).toContain("8x16");
  expect(findings[0]?.aiHandoff).toContain("8x16");
});

test("fixture with standard shapes and exclusions is clean", async () => {
  const report = await reportForFixture(fixtures.namespaceUnbalancedRunnerShapeOk);
  expect(report.findings.some((finding) => finding.ruleId === ruleId)).toBe(false);
});

test.each([
  { name: "4x16", runsOn: "nscloud-ubuntu-24.04-amd64-4x16", recommended: "8x16" },
  { name: "2x8", runsOn: "nscloud-ubuntu-24.04-amd64-2x8", recommended: "4x8" },
  { name: "8x32", runsOn: "nscloud-ubuntu-24.04-amd64-8x32", recommended: "16x32" },
  { name: "16x64", runsOn: "nscloud-ubuntu-24.04-amd64-16x64", recommended: "32x64" },
  { name: "4x32", runsOn: "nscloud-ubuntu-24.04-amd64-4x32", recommended: "16x32" },
  { name: "2x2", runsOn: "nscloud-ubuntu-24.04-amd64-2x2", recommended: "2x4" },
  { name: "windows shape", runsOn: "nscloud-windows-2022-amd64-4x16", recommended: "8x16" },
])("$name recommends $recommended", async ({ runsOn, recommended }) => {
  const findings = await scan(runsOn);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.suggestion).toContain(recommended);
});

test("memory-heavy shapes report the memory shortfall, not a vCPU one", async () => {
  const findings = await scan("nscloud-ubuntu-24.04-amd64-8x8");
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("without receiving its memory");
  expect(findings[0]?.why).toContain("only 8 GB of memory instead of 16 GB");
  expect(findings[0]?.why).not.toContain("8 vCPU instead of 8");
});

test.each([
  { name: "standard 2x4", runsOn: "nscloud-ubuntu-24.04-amd64-2x4" },
  { name: "standard 4x8", runsOn: "nscloud-ubuntu-24.04-amd64-4x8" },
  { name: "standard 8x16", runsOn: "nscloud-ubuntu-24.04-amd64-8x16" },
  { name: "standard 16x32", runsOn: "nscloud-ubuntu-24.04-amd64-16x32" },
  { name: "standard 32x64", runsOn: "nscloud-ubuntu-24.04-amd64-32x64" },
  { name: "profile", runsOn: "namespace-profile-builds" },
  { name: "macOS", runsOn: "nscloud-macos-tahoe-arm64-6x14" },
  { name: "Apple Silicon", runsOn: "nscloud-ubuntu-24.04-arm64-8x32;linux-on-apple-silicon=true" },
  { name: "special access", runsOn: "nscloud-ubuntu-24.04-amd64-64x128" },
  { name: "odd memory", runsOn: "nscloud-ubuntu-24.04-amd64-4x17" },
  { name: "expression", runsOn: "${{ matrix.runner }}" },
  { name: "bare label", runsOn: "nscloud-ubuntu-22.04" },
])("$name is not flagged", async ({ runsOn }) => {
  expect(await scan(runsOn)).toHaveLength(0);
});

test("Apple Silicon companion label suppresses the finding", async () => {
  expect(
    await scan([
      "nscloud-ubuntu-24.04-arm64-8x32",
      "namespace-features:linux-on-apple-silicon=true",
    ]),
  ).toHaveLength(0);
});

test("multiple companion labels keep the machine shape finding", async () => {
  expect(await scan(["nscloud-ubuntu-24.04-amd64-4x16", "nscloud-cache-tag-example"])).toHaveLength(
    1,
  );
});
