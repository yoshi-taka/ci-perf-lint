import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import type { Diagnostic, ReportData } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ruleId = "namespace-redundant-qemu-setup";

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
  const cwd = await tempDirs.create("apl-namespace-qemu-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace QEMU",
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

const qemu = { uses: "docker/setup-qemu-action@v3" };
const build = { uses: "docker/build-push-action@v6", with: { context: "." } };

test("fixture flags profile and label jobs once each", async () => {
  const report = await reportForFixture(fixtures.namespaceRedundantQemuSetupLike);
  const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
  expect(findings).toHaveLength(2);
  expect(findings[0]).toMatchObject({ severity: "warning", confidence: "medium" });
  expect(findings[0]?.message).toContain('Job "profile"');
  expect(findings[0]?.suggestion).toContain("Remove docker/setup-qemu-action");
  expect(findings[0]?.aiHandoff).toContain("Preserve build platforms");
});

test("fixture with local builders and non-Docker QEMU use is clean", async () => {
  const report = await reportForFixture(fixtures.namespaceRedundantQemuSetupOk);
  expect(report.findings.some((finding) => finding.ruleId === ruleId)).toBe(false);
});

test.each([
  { name: "profile", runsOn: "namespace-profile-builds" },
  { name: "nscloud machine label", runsOn: "nscloud-ubuntu-24.04-amd64-8x16" },
])("static $name runner fires", async ({ runsOn }) => {
  expect(await scan(runsOn, [qemu, build])).toHaveLength(1);
});

test.each([
  { name: "buildx bake CLI", step: { run: "docker buildx bake -f docker-bake.hcl" } },
  { name: "docker build CLI", step: { run: "docker build -t example/app ." } },
  {
    name: "bake action",
    step: { uses: "docker/bake-action@v6", with: { files: "docker-bake.hcl" } },
  },
])("$name counts as a build", async ({ step }) => {
  expect(await scan("namespace-profile-builds", [qemu, step])).toHaveLength(1);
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
  { name: "expression runner", runsOn: "${{ matrix.runner }}" },
  { name: "companion only", runsOn: "nscloud-cache-tag-example" },
])("$name is not flagged", async ({ runsOn }) => {
  expect(await scan(runsOn, [qemu, build])).toHaveLength(0);
});

test.each([
  { name: "default builder switch", steps: [{ run: "docker buildx use default" }, qemu, build] },
  {
    name: "local buildx setup",
    steps: [qemu, { uses: "docker/setup-buildx-action@v3" }, build],
  },
  { name: "no Docker build", steps: [qemu, { run: "echo done" }] },
  {
    name: "qemu-system VM",
    steps: [qemu, { run: "qemu-system-x86_64 -m 2G -hda disk.qcow2 -nographic" }, build],
  },
  { name: "qemu-img", steps: [qemu, { run: "qemu-img create -f qcow2 disk.qcow2 10G" }, build] },
  {
    name: "docker run with platform",
    steps: [qemu, { run: "docker run --platform linux/arm64 node:22-alpine" }, build],
  },
  {
    name: "printed QEMU command",
    steps: [qemu, { run: 'echo "qemu-system-arm -m 2G"' }, build],
  },
])("$name is not flagged", async ({ steps }) => {
  expect(await scan("namespace-profile-builds", steps)).toHaveLength(0);
});

test("one finding per job with several QEMU setups", async () => {
  const findings = await scan("namespace-profile-builds", [
    qemu,
    { uses: "docker/setup-qemu-action@v4" },
    build,
  ]);
  expect(findings).toHaveLength(1);
});

test("reusable workflow job is skipped", async () => {
  const findings = await scan("namespace-profile-builds", [qemu, build], {
    uses: "./.github/workflows/reusable.yml",
  });
  expect(findings).toHaveLength(0);
});
