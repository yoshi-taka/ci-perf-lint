import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { renderReport } from "../src/reporters.ts";
import { runCli } from "../src/main.ts";
import { createLogger, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import type { AuditMode, OutputFormat } from "../src/types.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());
const ruleId = "prefer-typescript-5-performance-milestone";
const workflowPath = ".github/workflows/compat.yml";
const packagePath = "packages/app/package.json";
const install = "npm install --no-save --ignore-scripts typescript@${{ matrix.typescript }}";
const checkout = { uses: "actions/checkout@v4" };

function job(extra: Record<string, unknown> = {}) {
  return {
    "runs-on": "ubuntu-latest",
    "timeout-minutes": 10,
    defaults: { run: { "working-directory": "packages/app" } },
    strategy: { matrix: { typescript: ["5.8.3", "5.9.3"] } },
    steps: [checkout, { run: install }, { run: "npm run typecheck" }],
    ...extra,
  };
}

function workflow(jobs: Record<string, ReturnType<typeof job>> = { compatibility: job() }) {
  return JSON.stringify({
    name: "compatibility",
    on: "push",
    concurrency: "compatibility",
    jobs,
  });
}

async function analyze(
  source = workflow(),
  files: Record<string, string> = {},
  mode: AuditMode = "strict",
) {
  const root = await dirs.create("apl-ts-compat-matrix-");
  const manifest = JSON.stringify({
    devDependencies: { typescript: "5.8.3" },
    scripts: { typecheck: "tsc --noEmit" },
  });
  await writeRepositoryFiles(root, {
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    [packagePath]: manifest,
    "packages/sibling/package.json": manifest,
    [workflowPath]: source,
    ...files,
  });
  return analyzeRepository({ cwd: root, targetPath: ".", mode, topCount: 1000 });
}

test.each(["strict", "exploratory"] as const)(
  "%s recognizes installation-to-compiler flow without suppressing the sibling",
  async (mode) => {
    const report = await analyze(workflow(), {}, mode);
    const upgrades = report.findings.filter((f) => f.ruleId === ruleId);
    expect(upgrades).toHaveLength(1);
    expect(upgrades[0]?.location.path).toBe("packages/sibling/package.json");
    expect(report.compatibilityFindings).toHaveLength(1);
    const retained = report.compatibilityFindings![0]!;
    expect(retained.location.path).toBe(packagePath);
    expect(retained.severity).toBe("suggestion");
    expect(retained.compatibilityTest).toEqual({
      tool: "typescript",
      workflow: workflowPath,
      job: "compatibility",
      versions: ["5.8.3", "5.9.3"],
    });
    expect(retained.suggestion).toContain("Preserve");
    expect(
      report.topAggregatedFindings
        .filter((f) => f.ruleId === ruleId)
        .flatMap((f) => f.locations)
        .some((location) => location.startsWith(packagePath)),
    ).toBe(false);
    expect(
      report.aiHandoff.some((line) => line.includes(`Review ${packagePath}'s TypeScript`)),
    ).toBe(false);
  },
);

test("include-only rows connect package paths and versions without cross-package inference", async () => {
  const source = workflow({
    compatibility: job({
      defaults: { run: { "working-directory": "${{ matrix.package }}" } },
      strategy: {
        matrix: {
          include: [
            { package: "packages/app", typescript: "5.8.3" },
            { package: "packages/app", typescript: "5.9.3" },
            { package: "packages/sibling", typescript: "5.8.3" },
          ],
        },
      },
    }),
  });
  const report = await analyze(source);
  expect(report.compatibilityFindings?.map((f) => f.location.path)).toEqual([packagePath]);
  expect(
    report.findings.some(
      (f) => f.ruleId === ruleId && f.location.path === "packages/sibling/package.json",
    ),
  ).toBe(true);
});

test.each([
  { strategy: { matrix: { typescript: ["5.8.3"] } } },
  { strategy: { matrix: { typescript: ["5.5.4", "5.9.3"] } } },
  { strategy: { matrix: { typescript: ["5.8.3", "5.9.3"], exclude: [{ typescript: "5.8.3" }] } } },
  { strategy: { matrix: { typescript: ["5.8.3", "5.9.3"], include: [{ typescript: "6.0.0" }] } } },
  { strategy: { matrix: "${{ fromJson(needs.versions.outputs.matrix) }}" } },
  {
    strategy: { matrix: { typescript: Array.from({ length: 65 }, (_, index) => `5.8.${index}`) } },
  },
  { if: false },
  { if: "${{ github.event_name == 'push' }}" },
  { "runs-on": "windows-latest" },
  { "runs-on": "${{ matrix.os }}" },
  { container: "node:22" },
  { env: { npm_config_dry_run: "true" } },
  { steps: [checkout, { run: install, if: false }, { run: "npm run typecheck" }] },
  { steps: [checkout, { run: install }, { run: "npm run typecheck", if: "false" }] },
  {
    steps: [
      checkout,
      { run: "npm install --no-save --ignore-scripts typescript@5.8.3" },
      { run: "npm run typecheck" },
    ],
  },
  { steps: [checkout, { run: `${install} --dry-run` }, { run: "npm run typecheck" }] },
  {
    steps: [
      checkout,
      { run: install.replace("--ignore-scripts ", "") },
      { run: "npm run typecheck" },
    ],
  },
  { steps: [checkout, { run: install }, { run: "echo 'tsc --noEmit'" }] },
  { steps: [checkout, { run: "npm run typecheck" }, { run: install }] },
  { steps: [checkout, { run: install }, { run: "npm ci" }, { run: "npm run typecheck" }] },
  {
    steps: [
      checkout,
      { run: install, "working-directory": "packages/sibling" },
      { run: "npm run typecheck" },
    ],
  },
  {
    steps: [
      checkout,
      { run: install },
      { uses: "example/unknown-action@v1" },
      { run: "npm run typecheck" },
    ],
  },
  {
    steps: [
      { uses: "actions/checkout@v4", with: { repository: "other/repo" } },
      { run: install },
      { run: "npm run typecheck" },
    ],
  },
  {
    steps: [
      { uses: "actions/checkout@v4", with: { ref: "older-branch" } },
      { run: install },
      { run: "npm run typecheck" },
    ],
  },
  { steps: [{ run: install }, { run: "npm run typecheck" }] },
])("uncertain matrix execution retains ordinary upgrade warnings: %j", async (extra) => {
  const report = await analyze(workflow({ compatibility: job(extra) }));
  expect(report.compatibilityFindings ?? []).toHaveLength(0);
  expect(report.findings.filter((f) => f.ruleId === ruleId)).toHaveLength(2);
});

test.each([
  { typecheck: "echo 'tsc --noEmit'" },
  { typecheck: "tsc --version" },
  { typecheck: "tsc --VERSION" },
  { typecheck: "tsc --noEmit -p ../sibling/tsconfig.json" },
  { typecheck: "tsc --noEmit", pretypecheck: "npm ci" },
  { typecheck: "cd ../sibling && tsc --noEmit" },
])("a script name alone does not prove compiler execution: %j", async (scripts) => {
  const report = await analyze(workflow(), {
    [packagePath]: JSON.stringify({ devDependencies: { typescript: "5.8.3" }, scripts }),
  });
  expect(report.compatibilityFindings ?? []).toHaveLength(0);
  expect(report.findings.some((f) => f.ruleId === ruleId && f.location.path === packagePath)).toBe(
    true,
  );
});

test.each([".npmrc", "packages/app/.npmrc"])(
  "unmodeled npm configuration stays unknown: %s",
  async (file) => {
    const report = await analyze(workflow(), { [file]: "package-lock-only=true\n" });
    expect(report.compatibilityFindings ?? []).toHaveLength(0);
  },
);

test("an unrelated later job cannot overwrite matching earlier evidence", async () => {
  const report = await analyze(
    workflow({
      compatibility: job(),
      unrelated: job({ strategy: { matrix: { typescript: ["5.5.4", "5.6.3"] } } }),
    }),
  );
  expect(report.compatibilityFindings?.[0]?.compatibilityTest?.job).toBe("compatibility");
});

test("reasoned suppression also applies to retained compatibility details", async () => {
  const report = await analyze(workflow(), {
    "package.json": JSON.stringify({
      workspaces: ["packages/*"],
      "ci-perf-lint": {
        suppressions: [
          { path: packagePath, ruleId, reason: "Tracked in a separate compatibility audit." },
        ],
      },
    }),
  });
  expect(report.compatibilityFindings ?? []).toHaveLength(0);
  expect(
    report.analysisWarnings.some((w) => w.kind === "refiner-effect" && w.source === packagePath),
  ).toBe(true);
});

test("normal summaries separate compatibility targets; detailed and JSON output retain evidence", async () => {
  const report = await analyze();
  const target = report.compatibilityFindings![0]!;
  for (const format of ["text", "markdown", "handoff"] satisfies OutputFormat[]) {
    const summary = renderReport(report, format);
    expect(summary).toContain("Recognized 1 compatibility-test target");
    const detail = renderReport(report, format, { findingsOnly: true });
    expect(detail).toContain(target.message);
    expect(detail).toContain("5.8.3, 5.9.3");
    const noActionable = renderReport(
      {
        ...report,
        findings: [],
        topFindings: [],
        topAggregatedFindings: [],
      },
      format,
    );
    expect(noActionable).toContain("No actionable findings");
    expect(noActionable).toContain("Recognized 1 compatibility-test target");
  }
  const json = JSON.parse(renderReport(report, "json"));
  expect(json.compatibilityFindings[0].compatibilityTest.versions).toEqual(["5.8.3", "5.9.3"]);
  expect(json.compatibilityFindings[0].source).toBeUndefined();
  const flat = JSON.parse(renderReport(report, "json", { findingsOnly: true }));
  expect(flat.some((f: { message: string }) => f.message === target.message)).toBe(true);
  const limited = JSON.parse(
    renderReport(report, "json", {
      findingsOnly: true,
      topCount: 1,
      topCountExplicit: true,
    }),
  );
  expect(limited).toHaveLength(1);
  expect(limited[0].compatibilityTest).toBeUndefined();
});

test("compatibility details survive nested-repository merging with prefixed evidence paths", async () => {
  const root = await dirs.create("apl-nested-ts-compat-");
  const files: Record<string, string> = {};
  for (const name of ["service-a", "service-b"]) {
    files[`${name}/.git/HEAD`] = "ref: refs/heads/main\n";
    files[`${name}/package.json`] = JSON.stringify({ workspaces: ["packages/*"] });
    files[`${name}/${packagePath}`] = JSON.stringify({
      devDependencies: { typescript: "5.8.3" },
      scripts: { typecheck: "tsc --noEmit" },
    });
    files[`${name}/${workflowPath}`] = workflow();
  }
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({ cwd: root, targetPath: ".", topCount: 100 });
  expect(report.compatibilityFindings).toHaveLength(2);
  for (const finding of report.compatibilityFindings!) {
    const prefix = finding.location.path.split("/")[0];
    expect(finding.compatibilityTest?.workflow).toBe(`${prefix}/${workflowPath}`);
    expect(finding.location.path).toBe(`${prefix}/${packagePath}`);
  }
});

test("retained compatibility targets alone do not fail the CLI, even with detailed output", async () => {
  const root = await dirs.create("apl-ts-compat-cli-");
  const manifest = {
    devDependencies: { typescript: "5.8.3" },
    scripts: { typecheck: "tsc --noEmit" },
  };
  await writeRepositoryFiles(root, {
    "package.json": JSON.stringify(manifest),
    [workflowPath]: workflow({
      compatibility: job({ defaults: { run: { "working-directory": "." } } }),
    }),
  });
  const report = await analyzeRepository({ cwd: root, targetPath: ".", topCount: 1000 });
  expect(report.compatibilityFindings).toHaveLength(1);
  expect(report.findings.some((finding) => finding.ruleId === ruleId)).toBe(false);
  // Isolate exit status from unrelated workflow/performance rules.
  await writeRepositoryFiles(root, {
    "package.json": JSON.stringify({
      ...manifest,
      "ci-perf-lint": {
        suppressions: report.findings.map((finding) => ({
          path: finding.location.path,
          ruleId: finding.ruleId,
          reason: "Isolate compatibility exit status.",
        })),
      },
    }),
  });
  for (const args of [[], ["--findings-only"]]) {
    const { logger, lines } = createLogger();
    expect(await runCli(args, root, logger)).toBe(0);
    expect(lines.join("\n")).toContain(
      args.length ? "compatibility-test target" : "Recognized 1 compatibility-test target",
    );
  }
});
