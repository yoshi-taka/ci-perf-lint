import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import type { Diagnostic, ReportData } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ruleId = "namespace-artifact-actions";

async function reportForFixture(fixture: string): Promise<ReportData> {
  return analyzeRepositoryForRule(
    { cwd: fixture, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
}

async function scan(
  steps: readonly Record<string, unknown>[],
  extraJobs: Record<string, unknown> = {},
  job: Record<string, unknown> = {},
): Promise<Diagnostic[]> {
  const cwd = await tempDirs.create("apl-namespace-artifacts-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace artifacts",
      on: "push",
      jobs: { build: { "runs-on": "namespace-profile-builds", steps, ...job }, ...extraJobs },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

const upload = { uses: "actions/upload-artifact@v4", with: { name: "app", path: "dist" } };
const download = { uses: "actions/download-artifact@v4", with: { name: "app", path: "dist" } };

test("fixture flags upload, download and combined jobs once each", async () => {
  const report = await reportForFixture(fixtures.namespaceArtifactActionsLike);
  const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
  expect(findings).toHaveLength(3);
  expect(findings[0]).toMatchObject({ severity: "suggestion", confidence: "medium" });
  expect(findings[0]?.message).toContain('Job "upload"');
  expect(findings[0]?.suggestion).toContain("namespace-actions/upload-artifact@v1");
  expect(
    findings.find((finding) => finding.message.includes('Job "download"'))?.suggestion,
  ).toContain("namespace-actions/download-artifact@v2");
  expect(findings[0]?.aiHandoff).toContain("GitHub-hosted job");
});

test("fixture with mixed runners, release and container jobs is clean", async () => {
  const report = await reportForFixture(fixtures.namespaceArtifactActionsOk);
  expect(report.findings.some((finding) => finding.ruleId === ruleId)).toBe(false);
});

test.each([
  { name: "upload", step: upload },
  { name: "download", step: download },
  { name: "both directions", step: undefined },
])("$name fires on a Namespace profile", async ({ step }) => {
  expect(await scan(step ? [step] : [upload, download])).toHaveLength(1);
});

test("nscloud machine label fires", async () => {
  const cwd = await tempDirs.create("apl-namespace-artifacts-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace artifacts",
      on: "push",
      jobs: { build: { "runs-on": "nscloud-ubuntu-24.04-amd64-8x16", steps: [upload] } },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
  expect(report.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);
});

test.each([
  {
    name: "GitHub-hosted consumer",
    extraJobs: { hosted: { "runs-on": "ubuntu-latest", steps: [download] } },
  },
  {
    name: "release publishing in another job",
    extraJobs: {
      release: {
        "runs-on": "namespace-profile-builds",
        steps: [{ uses: "softprops/action-gh-release@v2", with: { files: "dist/app" } }],
      },
    },
  },
])("$name suppresses the finding", async ({ extraJobs }) => {
  expect(await scan([upload], extraJobs)).toHaveLength(0);
});

test.each([
  {
    name: "already using Namespace artifact action",
    steps: [{ uses: "namespace-actions/upload-artifact@v1" }, upload],
  },
  {
    name: "cross-run download",
    steps: [
      {
        uses: "actions/download-artifact@v4",
        with: { "run-id": "123", "github-token": "${{ secrets.GITHUB_TOKEN }}" },
      },
    ],
  },
  {
    name: "gh release upload",
    steps: [upload, { run: "gh release upload v1 dist/app" }],
  },
])("$name is not flagged", async ({ steps }) => {
  expect(await scan(steps)).toHaveLength(0);
});

test("container job is skipped", async () => {
  expect(await scan([upload], {}, { container: { image: "node:22" } })).toHaveLength(0);
});

test("standard hosted and expression runners are skipped", async () => {
  for (const runsOn of ["ubuntu-latest", "${{ matrix.runner }}", "nscloud-cache-tag-example"]) {
    const cwd = await tempDirs.create("apl-namespace-artifacts-");
    await writeRepositoryFiles(cwd, {
      ".github/workflows/ci.yml": stringify({
        name: "Namespace artifacts",
        on: "push",
        jobs: { build: { "runs-on": runsOn, steps: [upload] } },
      }),
    });
    const report = await analyzeRepositoryForRule(
      { cwd, targetPath: ".", mode: "exploratory", topCount: 1000 },
      { id: ruleId, severity: "suggestion" },
    );
    expect(report.findings.some((finding) => finding.ruleId === ruleId)).toBe(false);
  }
});

test("reusable workflow job is skipped", async () => {
  expect(await scan([upload], {}, { uses: "./.github/workflows/reusable.yml" })).toHaveLength(0);
});
