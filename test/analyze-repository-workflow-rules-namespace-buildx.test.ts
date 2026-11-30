import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import type { Diagnostic, ReportData } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ruleId = "namespace-redundant-buildx-setup";

async function reportForFixture(fixture: string): Promise<ReportData> {
  return analyzeRepositoryForRule(
    { cwd: fixture, targetPath: ".", mode: "strict", topCount: 1000 },
    { id: ruleId, severity: "warning" },
  );
}

async function scan(
  runsOn: unknown,
  steps: readonly Record<string, unknown>[],
  job: Record<string, unknown> = {},
): Promise<Diagnostic[]> {
  const cwd = await tempDirs.create("apl-namespace-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace",
      on: "push",
      jobs: { build: { "runs-on": runsOn, ...job, steps } },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    { id: ruleId, severity: "warning" },
  );
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

const setupBuildx = { uses: "docker/setup-buildx-action@v3" };
const buildPush = { uses: "docker/build-push-action@v6", with: { context: "." } };

test("fixture flags profile and nscloud label jobs once each", async () => {
  const report = await reportForFixture(fixtures.namespaceRedundantBuildxSetupLike);
  const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
  expect(findings).toHaveLength(2);
  expect(findings[0]).toMatchObject({ severity: "warning", confidence: "high" });
  expect(findings[0]?.message).toContain('Job "profile"');
  expect(findings[0]?.suggestion).toContain("Remove docker/setup-buildx-action");
  expect(findings[0]?.aiHandoff).toContain("Preserve the Docker build steps");
});

test("fixture with explicit local builders and non-Namespace runners is clean", async () => {
  const report = await reportForFixture(fixtures.namespaceRedundantBuildxSetupOk);
  expect(report.findings.some((finding) => finding.ruleId === ruleId)).toBe(false);
});

test.each([
  { name: "profile", runsOn: "namespace-profile-builds" },
  {
    name: "profile with cache override",
    runsOn: "namespace-profile-builds;overrides.cache-tag=shared",
  },
  { name: "nscloud label", runsOn: "nscloud-ubuntu-24.04-amd64-8x16" },
  {
    name: "nscloud label array with companion",
    runsOn: ["nscloud-macos-tahoe-arm64-6x14", "nscloud-cache-tag-example"],
  },
])("static $name runner fires", async ({ runsOn }) => {
  expect(await scan(runsOn, [setupBuildx, buildPush])).toHaveLength(1);
});

test.each([
  { name: "docker build CLI", step: { run: "docker build -t example/app ." } },
  { name: "buildx build CLI", step: { run: "docker buildx build --push -t example/app ." } },
  { name: "bake CLI", step: { run: "docker buildx bake -f docker-bake.hcl" } },
  {
    name: "bake action",
    step: { uses: "docker/bake-action@v6", with: { files: "docker-bake.hcl" } },
  },
])("$name still counts as a build", async ({ step }) => {
  expect(await scan("namespace-profile-builds", [setupBuildx, step])).toHaveLength(1);
});

test.each([
  {
    name: "no-remote-builders label",
    runsOn: ["nscloud-ubuntu-24.04-amd64-8x16-with-builders", "nscloud-no-remote-builders"],
  },
  {
    name: "in-runner-builder label",
    runsOn: [
      "nscloud-ubuntu-24.04-amd64-8x16-with-cache-with-builders",
      "nscloud-in-runner-builder",
    ],
  },
  { name: "standard hosted runner", runsOn: "ubuntu-latest" },
  { name: "expression runner", runsOn: "${{ matrix.runner }}" },
  { name: "companion label only", runsOn: "nscloud-cache-tag-example" },
])("$name is not flagged", async ({ runsOn }) => {
  expect(await scan(runsOn, [setupBuildx, buildPush])).toHaveLength(0);
});

test.each([
  {
    name: "default builder switch",
    steps: [{ run: "docker buildx use default" }, setupBuildx, buildPush],
  },
  { name: "no build", steps: [setupBuildx, { run: "echo done" }] },
  {
    name: "namespace replacement action",
    steps: [{ uses: "namespacelabs/nscloud-setup-buildx-action@v0" }, buildPush],
  },
  {
    name: "printed build command",
    steps: [setupBuildx, { run: 'echo "docker buildx build --push ."' }],
  },
])("$name is not flagged", async ({ steps }) => {
  expect(await scan("namespace-profile-builds", steps)).toHaveLength(0);
});

test("one finding per job even with several build steps", async () => {
  const findings = await scan("namespace-profile-builds", [
    setupBuildx,
    buildPush,
    { uses: "docker/bake-action@v6" },
    { uses: "docker/setup-buildx-action@v4" },
  ]);
  expect(findings).toHaveLength(1);
});

test("reusable workflow job is skipped", async () => {
  const findings = await scan("namespace-profile-builds", [setupBuildx, buildPush], {
    uses: "./.github/workflows/reusable.yml",
  });
  expect(findings).toHaveLength(0);
});
