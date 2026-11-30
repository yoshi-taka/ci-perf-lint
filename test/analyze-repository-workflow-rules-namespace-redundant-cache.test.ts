import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import type { Diagnostic, ReportData } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ruleId = "namespace-redundant-setup-cache";

async function reportForFixture(fixture: string): Promise<ReportData> {
  return analyzeRepositoryForRule(
    { cwd: fixture, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
}

async function scan(
  runsOn: unknown,
  steps: readonly Record<string, unknown>[],
  job: Record<string, unknown> = {},
): Promise<Diagnostic[]> {
  const cwd = await tempDirs.create("apl-namespace-redundant-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace redundant cache",
      on: "push",
      jobs: { build: { "runs-on": runsOn, ...job, steps } },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "exploratory", topCount: 1000 },
    { id: ruleId, severity: "suggestion" },
  );
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

const namespaceCache = (cache?: string, path?: unknown) => ({
  uses: "namespacelabs/nscloud-cache-action@v1",
  with: { ...(cache ? { cache } : {}), ...(path ? { path } : {}) },
});
const npmCache = namespaceCache("npm");

test("fixture flags node, go and ruby jobs once each", async () => {
  const report = await reportForFixture(fixtures.namespaceRedundantSetupCacheLike);
  const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
  expect(findings).toHaveLength(3);
  expect(findings[0]).toMatchObject({ severity: "suggestion", confidence: "medium" });
  expect(findings[0]?.message).toContain('Job "node"');
  expect(findings[0]?.suggestion).toContain("Disable the redundant built-in cache");
  expect(findings[0]?.aiHandoff).toContain("Preserve version inputs");
});

test("fixture flags the provider-gated expression job too", async () => {
  const report = await reportForFixture(fixtures.namespaceRedundantSetupCacheOk);
  const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain('Job "provider-gated-expression"');
});

test.each([
  {
    name: "node without cache input",
    setup: { uses: "actions/setup-node@v6", with: { "node-version": "22" } },
    cache: npmCache,
  },
  {
    name: "node with explicit yarn cache",
    setup: { uses: "actions/setup-node@v6", with: { "node-version": "22", cache: "yarn" } },
    cache: namespaceCache("yarn"),
  },
  {
    name: "node provider-gated expression",
    setup: {
      uses: "actions/setup-node@v6",
      with: { "node-version": "22", cache: "${{ env.PROVIDER != 'namespace' && 'yarn' || '' }}" },
    },
    cache: npmCache,
  },
  {
    name: "go without cache input",
    setup: { uses: "actions/setup-go@v6", with: { "go-version": "1.24" } },
    cache: namespaceCache("go"),
  },
  {
    name: "java with gradle cache",
    setup: {
      uses: "actions/setup-java@v5",
      with: { "java-version": "21", distribution: "temurin", cache: "gradle" },
    },
    cache: namespaceCache("gradle"),
  },
  {
    name: "ruby with bundler cache",
    setup: { uses: "ruby/setup-ruby@v1", with: { "ruby-version": "3.2", "bundler-cache": true } },
    cache: namespaceCache("ruby"),
  },
  {
    name: "pnpm action-setup with cache input",
    setup: {
      uses: "pnpm/action-setup@v4",
      with: { version: 9, "cache-dependency-path": "pnpm-lock.yaml" },
    },
    cache: namespaceCache("pnpm"),
  },
  {
    name: "python with pip cache",
    setup: { uses: "actions/setup-python@v6", with: { "python-version": "3.12", cache: "pip" } },
    cache: namespaceCache("python"),
  },
])("$name fires when the family overlaps", async ({ setup, cache }) => {
  expect(await scan("namespace-profile-builds", [setup, cache])).toHaveLength(1);
});

test.each([
  {
    name: "node yarn cache vs namespace npm",
    setup: { uses: "actions/setup-node@v6", with: { "node-version": "22", cache: "yarn" } },
    cache: npmCache,
  },
  {
    name: "node npm cache vs namespace rust",
    setup: { uses: "actions/setup-node@v6", with: { "node-version": "22", cache: "npm" } },
    cache: namespaceCache("rust"),
  },
  {
    name: "go cache vs namespace npm",
    setup: { uses: "actions/setup-go@v6", with: { "go-version": "1.24" } },
    cache: npmCache,
  },
  {
    name: "java gradle cache vs namespace maven",
    setup: {
      uses: "actions/setup-java@v5",
      with: { "java-version": "21", distribution: "temurin", cache: "gradle" },
    },
    cache: namespaceCache("maven"),
  },
  {
    name: "ruby bundler cache vs namespace npm",
    setup: { uses: "ruby/setup-ruby@v1", with: { "ruby-version": "3.2", "bundler-cache": true } },
    cache: npmCache,
  },
])("$name is not flagged without family overlap", async ({ setup, cache }) => {
  expect(await scan("namespace-profile-builds", [setup, cache])).toHaveLength(0);
});

test.each([
  {
    name: "node package-manager-cache false",
    setup: {
      uses: "actions/setup-node@v6",
      with: { "node-version": "22", "package-manager-cache": false },
    },
  },
  {
    name: "node package-manager-cache false string",
    setup: {
      uses: "actions/setup-node@v6",
      with: { "node-version": "22", "package-manager-cache": "false" },
    },
  },
  {
    name: "node package-manager-cache false with empty legacy cache",
    setup: {
      uses: "actions/setup-node@v6",
      with: { "node-version": "22", "package-manager-cache": false, cache: "" },
    },
  },
  {
    name: "node legacy cache empty",
    setup: { uses: "actions/setup-node@v6", with: { "node-version": "22", cache: "" } },
  },
  {
    name: "node legacy cache false",
    setup: { uses: "actions/setup-node@v6", with: { "node-version": "22", cache: false } },
  },
  {
    name: "go cache false",
    setup: { uses: "actions/setup-go@v6", with: { "go-version": "1.24", cache: false } },
  },
  {
    name: "go cache empty",
    setup: { uses: "actions/setup-go@v6", with: { "go-version": "1.24", cache: "" } },
  },
  {
    name: "ruby bundler-cache false",
    setup: { uses: "ruby/setup-ruby@v1", with: { "ruby-version": "3.2", "bundler-cache": false } },
  },
  {
    name: "bun has no built-in dependency cache",
    setup: { uses: "oven-sh/setup-bun@v2", with: { "bun-version": "1.4" } },
  },
  {
    name: "node package-manager-cache false but legacy cache set",
    setup: {
      uses: "actions/setup-node@v6",
      with: { "node-version": "22", "package-manager-cache": false, cache: "yarn" },
    },
  },
])("$name is not flagged", async ({ setup }) => {
  expect(await scan("namespace-profile-builds", [setup, npmCache])).toHaveLength(0);
});

test.each([
  {
    name: "exact path",
    cache: namespaceCache(undefined, "node_modules"),
    step: { uses: "actions/cache@v6", with: { path: "node_modules", key: "deps" } },
  },
  {
    name: "tilde and HOME path",
    cache: namespaceCache(undefined, "~/.cache/yarn"),
    step: { uses: "actions/cache@v6", with: { path: "~/.cache/yarn", key: "yarn" } },
  },
  {
    name: "nested path",
    cache: namespaceCache(undefined, ".yarn/cache"),
    step: { uses: "actions/cache/save@v6", with: { path: ".yarn/cache/v3", key: "yarn" } },
  },
  {
    name: "multiline overlapping path",
    cache: namespaceCache(undefined, "/cache/one\n/cache/two"),
    step: { uses: "actions/cache@v6", with: { path: "/cache/two", key: "two" } },
  },
])("actions/cache $name overlap fires", async ({ cache, step }) => {
  expect(await scan("namespace-profile-builds", [step, cache])).toHaveLength(1);
});

test.each([
  {
    name: "unrelated path",
    cache: namespaceCache(undefined, "node_modules"),
    step: { uses: "actions/cache@v6", with: { path: ".next/cache", key: "next" } },
  },
  {
    name: "no explicit namespace path",
    cache: namespaceCache("npm"),
    step: { uses: "actions/cache@v6", with: { path: "node_modules", key: "deps" } },
  },
  {
    name: "restore-only",
    cache: namespaceCache(undefined, "node_modules"),
    step: { uses: "actions/cache/restore@v6", with: { path: "node_modules", key: "deps" } },
  },
])("actions/cache $name is not flagged", async ({ cache, step }) => {
  expect(await scan("namespace-profile-builds", [step, cache])).toHaveLength(0);
});

test("no Namespace cache action means no finding", async () => {
  expect(
    await scan("namespace-profile-builds", [
      { uses: "actions/setup-node@v6", with: { "node-version": "22" } },
    ]),
  ).toHaveLength(0);
});

test("one finding per job with overlapping setup and actions/cache steps", async () => {
  const findings = await scan("namespace-profile-builds", [
    { uses: "actions/setup-node@v6", with: { "node-version": "22" } },
    { uses: "actions/cache@v6", with: { path: "node_modules", key: "deps" } },
    namespaceCache("npm", "node_modules"),
  ]);
  expect(findings).toHaveLength(1);
});

test.each([
  { name: "standard hosted", runsOn: "ubuntu-latest" },
  { name: "expression", runsOn: "${{ matrix.runner }}" },
  { name: "companion only", runsOn: "nscloud-cache-tag-example" },
])("$name is not flagged", async ({ runsOn }) => {
  expect(
    await scan(runsOn, [
      { uses: "actions/setup-node@v6", with: { "node-version": "22" } },
      npmCache,
    ]),
  ).toHaveLength(0);
});

test("reusable workflow job is skipped", async () => {
  const findings = await scan(
    "namespace-profile-builds",
    [{ uses: "actions/setup-node@v6", with: { "node-version": "22" } }, npmCache],
    { uses: "./.github/workflows/reusable.yml" },
  );
  expect(findings).toHaveLength(0);
});
