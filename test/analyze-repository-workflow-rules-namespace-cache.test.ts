import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import type { Diagnostic, ReportData } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ruleId = "namespace-build-gha-cache-export";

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
  const cwd = await tempDirs.create("apl-namespace-cache-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace cache",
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

test("fixture flags action, bake and CLI exports once per job", async () => {
  const report = await reportForFixture(fixtures.namespaceGhaCacheExportLike);
  const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
  expect(findings).toHaveLength(3);
  expect(findings[0]).toMatchObject({ severity: "warning", confidence: "high" });
  expect(findings[0]?.message).toContain('Job "action"');
  expect(findings[0]?.suggestion).toContain("Keep conditional writes");
  expect(findings[0]?.aiHandoff).toContain("registry caches");
});

test("fixture with conditional, registry and local-builder cases is clean", async () => {
  const report = await reportForFixture(fixtures.namespaceGhaCacheExportOk);
  expect(report.findings.some((finding) => finding.ruleId === ruleId)).toBe(false);
});

test.each([
  {
    name: "cache-from",
    step: { uses: "docker/build-push-action@v6", with: { "cache-from": "type=gha" } },
  },
  {
    name: "cache-to with dynamic scope",
    step: {
      uses: "docker/build-push-action@v6",
      with: { "cache-to": "type=gha,mode=max,scope=build-${{ matrix.arch }}" },
    },
  },
  {
    name: "bake action",
    step: { uses: "docker/bake-action@v6", with: { "cache-to": "type=gha" } },
  },
  { name: "CLI equals form", step: { run: "docker build --cache-to=type=gha,mode=max ." } },
  { name: "CLI space form", step: { run: "docker buildx build --cache-from type=gha ." } },
  {
    name: "multi-value with registry",
    step: {
      uses: "docker/build-push-action@v6",
      with: { "cache-from": "type=local,src=/tmp\ntype=gha" },
    },
  },
])("literal $name export fires", async ({ step }) => {
  expect(await scan("namespace-profile-builds", [step])).toHaveLength(1);
});

test.each([
  { name: "nscloud machine label", runsOn: "nscloud-ubuntu-24.04-amd64-8x16" },
  {
    name: "profile with cache override",
    runsOn: "namespace-profile-builds;overrides.cache-tag=shared",
  },
])("static $name runner fires", async ({ runsOn }) => {
  expect(
    await scan(runsOn, [{ uses: "docker/build-push-action@v6", with: { "cache-to": "type=gha" } }]),
  ).toHaveLength(1);
});

test.each([
  {
    name: "no-remote-builders",
    runsOn: ["nscloud-ubuntu-24.04-amd64-8x16-with-builders", "nscloud-no-remote-builders"],
  },
  {
    name: "in-runner-builder",
    runsOn: ["nscloud-ubuntu-24.04-amd64-8x16-with-cache", "nscloud-in-runner-builder"],
  },
  { name: "standard hosted", runsOn: "ubuntu-latest" },
  { name: "expression", runsOn: "${{ matrix.runner }}" },
  { name: "companion only", runsOn: "nscloud-cache-tag-example" },
])("$name is not flagged", async ({ runsOn }) => {
  expect(
    await scan(runsOn, [{ uses: "docker/build-push-action@v6", with: { "cache-to": "type=gha" } }]),
  ).toHaveLength(0);
});

test.each([
  {
    name: "registry backend",
    step: {
      uses: "docker/build-push-action@v6",
      with: { "cache-to": "type=registry,ref=example/app:cache" },
    },
  },
  {
    name: "dynamic backend",
    step: { uses: "docker/build-push-action@v6", with: { "cache-to": "${{ inputs.cache }}" } },
  },
  {
    name: "push-only expression",
    step: {
      uses: "docker/build-push-action@v6",
      with: { "cache-to": "${{ github.event_name == 'push' && 'type=gha,mode=max' || '' }}" },
    },
  },
  { name: "printed command", step: { run: 'echo "docker build --cache-to type=gha ."' } },
  {
    name: "default builder switch",
    step: { run: "docker buildx use default" },
    withBuild: true,
  },
])(
  "$name is not flagged",
  async ({ step, withBuild }: { step: Record<string, unknown>; withBuild?: boolean }) => {
    const build = {
      uses: "docker/build-push-action@v6",
      with: { context: ".", "cache-to": "type=gha,mode=max" },
    };
    const steps = withBuild ? [step, build] : [step];
    expect(await scan("namespace-profile-builds", steps)).toHaveLength(0);
  },
);

test("one finding per job with multiple gha export steps", async () => {
  const findings = await scan("namespace-profile-builds", [
    { uses: "docker/build-push-action@v6", with: { "cache-to": "type=gha" } },
    { run: "docker build --cache-to type=gha ." },
  ]);
  expect(findings).toHaveLength(1);
});

test("reusable workflow job is skipped", async () => {
  const findings = await scan(
    "namespace-profile-builds",
    [{ uses: "docker/build-push-action@v6", with: { "cache-to": "type=gha" } }],
    { uses: "./.github/workflows/reusable.yml" },
  );
  expect(findings).toHaveLength(0);
});
