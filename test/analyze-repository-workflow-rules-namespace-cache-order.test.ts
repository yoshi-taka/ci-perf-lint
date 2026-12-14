import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import type { Diagnostic, ReportData } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ids = {
  checkout: "namespace-cache-before-checkout",
  toolchain: "namespace-cache-before-toolchain",
  install: "namespace-cache-after-install",
} as const;

type RuleId = (typeof ids)[keyof typeof ids];

function modeFor(id: RuleId): "strict" | "exploratory" {
  return id === ids.install ? "exploratory" : "strict";
}

function severityFor(id: RuleId): "warning" | "suggestion" {
  return id === ids.install ? "suggestion" : "warning";
}

async function reportForFixture(fixture: string, id: RuleId): Promise<ReportData> {
  return analyzeRepositoryForRule(
    { cwd: fixture, targetPath: ".", mode: modeFor(id), topCount: 1000 },
    { id, severity: severityFor(id) },
  );
}

async function scan(
  id: RuleId,
  steps: readonly Record<string, unknown>[],
  job: Record<string, unknown> = {},
): Promise<Diagnostic[]> {
  const cwd = await tempDirs.create("apl-namespace-order-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace cache order",
      on: "push",
      jobs: { build: { "runs-on": "namespace-profile-builds", ...job, steps } },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: modeFor(id), topCount: 1000 },
    { id, severity: severityFor(id) },
  );
  return report.findings.filter((finding) => finding.ruleId === id);
}

const cache = (withValues: Record<string, unknown>) => ({
  uses: "namespacelabs/nscloud-cache-action@v1",
  with: withValues,
});

test("checkout fixture flags three jobs once each", async () => {
  const report = await reportForFixture(fixtures.namespaceCacheBeforeCheckoutLike, ids.checkout);
  const findings = report.findings.filter((finding) => finding.ruleId === ids.checkout);
  expect(findings).toHaveLength(3);
  expect(findings[0]).toMatchObject({ severity: "warning", confidence: "medium" });
  expect(findings[0]?.message).toContain('Job "workspace-path"');
  expect(findings[0]?.aiHandoff).toContain("move the checkout step");
});

test("checkout exclusions fixture is clean", async () => {
  const report = await reportForFixture(fixtures.namespaceCacheBeforeCheckoutOk, ids.checkout);
  expect(report.findings.some((finding) => finding.ruleId === ids.checkout)).toBe(false);
});

test.each([
  { name: "relative path", path: "node_modules", checkout: {} },
  { name: "workspace path", path: "${{ github.workspace }}/target", checkout: {} },
  { name: "subtree checkout", path: "source/node_modules", checkout: { path: "source" } },
  { name: "dot checkout", path: ".turbo/cache", checkout: { path: "." } },
])("checkout $name overlap fires", async ({ path, checkout }) => {
  const steps = [cache({ path }), { uses: "actions/checkout@v6", with: checkout }];
  expect(await scan(ids.checkout, steps)).toHaveLength(1);
});

test.each([
  { name: "home path", path: "~/.cache/yarn", checkout: {} },
  { name: "absolute path", path: "/home/runner/.rustup", checkout: {} },
  {
    name: "unrelated subtree",
    path: "node_modules",
    checkout: { path: "ts-ref" },
  },
  {
    name: "expression checkout path",
    path: "node_modules",
    checkout: { path: "${{ matrix.path }}" },
  },
])("checkout $name is not flagged", async ({ path, checkout }) => {
  const steps = [cache({ path }), { uses: "actions/checkout@v6", with: checkout }];
  expect(await scan(ids.checkout, steps)).toHaveLength(0);
});

test("toolchain fixture flags two jobs once each", async () => {
  const report = await reportForFixture(fixtures.namespaceCacheBeforeToolchainLike, ids.toolchain);
  const findings = report.findings.filter((finding) => finding.ruleId === ids.toolchain);
  expect(findings).toHaveLength(2);
  expect(findings[0]?.message).toContain("Java/Gradle");
  expect(findings[0]?.suggestion).toContain("Move the Java/Gradle setup");
});

test("toolchain exclusions fixture is clean", async () => {
  const report = await reportForFixture(fixtures.namespaceCacheBeforeToolchainOk, ids.toolchain);
  expect(report.findings.some((finding) => finding.ruleId === ids.toolchain)).toBe(false);
});

test.each([
  {
    name: "gradle with setup-java",
    preset: "gradle",
    setup: {
      uses: "actions/setup-java@v6",
      with: { distribution: "temurin", "java-version": "21" },
    },
    label: "Java/Gradle",
  },
  {
    name: "pnpm with action-setup",
    preset: "pnpm",
    setup: { uses: "pnpm/action-setup@v4" },
    label: "pnpm",
  },
  {
    name: "go with setup-go",
    preset: "go",
    setup: { uses: "actions/setup-go@v6", with: { "go-version": "1.24" } },
    label: "Go",
  },
])("toolchain $name fires", async ({ preset, setup, label }) => {
  const findings = await scan(ids.toolchain, [cache({ cache: preset }), setup]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain(label);
});

test.each([
  {
    name: "unrelated setup",
    preset: "npm",
    setup: { uses: "actions/setup-go@v6", with: { "go-version": "1.24" } },
  },
  {
    name: "rust toolchain later",
    preset: "rust",
    setup: { uses: "actions-rust-lang/setup-rust-toolchain@v1", with: { cache: false } },
  },
  {
    name: "nix cache first",
    preset: "nix",
    setup: { uses: "cachix/install-nix-action@v31" },
  },
  {
    name: "mise cache first",
    preset: "mise",
    setup: { uses: "jdx/mise-action@v2" },
  },
  {
    name: "toolchain before cache",
    preset: "gradle",
    setup: { uses: "actions/setup-java@v6", with: { distribution: "temurin" } },
    before: true,
  },
])("toolchain $name is not flagged", async ({ preset, setup, before }) => {
  const steps = before ? [setup, cache({ cache: preset })] : [cache({ cache: preset }), setup];
  expect(await scan(ids.toolchain, steps)).toHaveLength(0);
});

test("install fixture flags two jobs once each", async () => {
  const report = await reportForFixture(fixtures.namespaceCacheAfterInstallLike, ids.install);
  const findings = report.findings.filter((finding) => finding.ruleId === ids.install);
  expect(findings).toHaveLength(2);
  expect(findings[0]).toMatchObject({ severity: "suggestion", confidence: "medium" });
  expect(findings[0]?.message).toContain('Job "pnpm"');
  expect(findings[0]?.aiHandoff).toContain("matching install step");
});

test("install exclusions fixture is clean", async () => {
  const report = await reportForFixture(fixtures.namespaceCacheAfterInstallOk, ids.install);
  expect(report.findings.some((finding) => finding.ruleId === ids.install)).toBe(false);
});

test.each([
  { name: "pnpm", install: "pnpm install", preset: "pnpm", family: "pnpm" },
  { name: "npm ci", install: "npm ci", preset: "npm", family: "npm" },
  { name: "yarn", install: "yarn install", preset: "yarn", family: "Yarn" },
  { name: "bun", install: "bun install", preset: "bun", family: "Bun" },
  { name: "go", install: "go mod download", preset: "go", family: "Go" },
  { name: "rust", install: "cargo fetch", preset: "rust", family: "Cargo" },
  {
    name: "python",
    install: "pip install -r requirements.txt",
    preset: "python",
    family: "Python",
  },
])("install $name fires on matching family", async ({ install, preset, family }) => {
  const findings = await scan(ids.install, [{ run: install }, cache({ cache: preset })]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain(family);
});

test.each([
  { name: "mismatched family", install: "bun install", preset: "rust" },
  { name: "path-only cache", install: "pnpm install", preset: undefined },
  { name: "matching install after cache", install: "pnpm install", preset: "pnpm", reversed: true },
])("install $name is not flagged", async ({ install, preset, reversed }) => {
  const steps = reversed
    ? [cache({ cache: preset }), { run: install }]
    : [{ run: install }, cache(preset ? { cache: preset } : { path: "~/.cache/yarn" })];
  expect(await scan(ids.install, steps)).toHaveLength(0);
});

test.each([
  { name: "echo bundle", run: 'echo "bundle install"', preset: "ruby" },
  { name: "echo composer", run: 'echo "composer install"', preset: "composer" },
  { name: "commented bundle", run: "# bundle install\necho done", preset: "ruby" },
])("install display text is not executed evidence: $name", async ({ run, preset }) => {
  expect(await scan(ids.install, [{ run }, cache({ cache: preset })])).toHaveLength(0);
});

test.each([
  { name: "bundle", run: "bundle install", preset: "ruby", family: "Bundler" },
  { name: "composer", run: "composer install", preset: "composer", family: "Composer" },
  { name: "poetry", run: "poetry install", preset: "poetry", family: "Python" },
  { name: "go get", run: "go get ./...", preset: "go", family: "Go" },
  { name: "gradle", run: "gradle build", preset: "gradle", family: "Java" },
  { name: "maven", run: "mvn dependency:go-offline", preset: "maven", family: "Java" },
  { name: "mvnw", run: "./mvnw dependency:go-offline", preset: "maven", family: "Java" },
])("real install invocation still fires: $name", async ({ run, preset, family }) => {
  const findings = await scan(ids.install, [{ run }, cache({ cache: preset })]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain(family);
});

test.each([
  { name: "standard hosted", runsOn: "ubuntu-latest" },
  { name: "expression runner", runsOn: "${{ matrix.runner }}" },
])("order rules skip $name", async ({ runsOn }) => {
  const cwd = await tempDirs.create("apl-namespace-order-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "Namespace cache order",
      on: "push",
      jobs: {
        build: {
          "runs-on": runsOn,
          steps: [cache({ path: "node_modules" }), { uses: "actions/checkout@v6" }],
        },
      },
    }),
  });
  for (const id of Object.values(ids)) {
    const report = await analyzeRepositoryForRule(
      { cwd, targetPath: ".", mode: modeFor(id), topCount: 1000 },
      { id, severity: severityFor(id) },
    );
    expect(report.findings.some((finding) => finding.ruleId === id)).toBe(false);
  }
});
