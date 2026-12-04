import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { renderReport } from "../src/reporters.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());
const ruleId = "prefer-typescript-5-performance-milestone";
const reason = "TypeScript 5.8.3 is the Angular 20 compatibility-test target.";
const packagePath = "examples/angular/package.json";

async function analyze(suppressions: unknown) {
  const root = await dirs.create("apl-reasoned-suppression-");
  const manifest = JSON.stringify(
    {
      devDependencies: { typescript: "5.8.3", eslint: "9.20.0" },
      scripts: { lint: "eslint ." },
    },
    null,
    2,
  );
  await writeRepositoryFiles(root, {
    "package.json": JSON.stringify({
      workspaces: ["examples/*"],
      "ci-perf-lint": { suppressions },
    }),
    [packagePath]: manifest,
    "examples/other/package.json": manifest,
  });
  return analyzeRepository({ cwd: root, targetPath: ".", topCount: 100, mode: "strict" });
}

test("a reasoned exact path/rule suppression affects neither siblings nor other rules", async () => {
  const report = await analyze([{ path: packagePath, ruleId, reason }]);
  expect(report.findings.some((f) => f.ruleId === ruleId && f.location.path === packagePath)).toBe(
    false,
  );
  expect(
    report.findings.some(
      (f) => f.ruleId === ruleId && f.location.path === "examples/other/package.json",
    ),
  ).toBe(true);
  expect(
    report.findings.some(
      (f) => f.ruleId === "prefer-eslint-concurrency" && f.location.path === packagePath,
    ),
  ).toBe(true);
  expect(
    report.topAggregatedFindings.some(
      (f) =>
        f.ruleId === ruleId && f.locations.some((location) => location.startsWith(packagePath)),
    ),
  ).toBe(false);
  expect(report.analysisWarnings).toContainEqual({
    kind: "refiner-effect",
    source: packagePath,
    message: `Suppressed 1 ${ruleId} finding(s): ${reason}`,
  });
  const json = JSON.parse(renderReport(report, "json"));
  expect(json.analysisWarnings.some((w: { message: string }) => w.message.includes(reason))).toBe(
    true,
  );
});

test.each([
  { path: packagePath, ruleId },
  { path: packagePath, ruleId, reason: "  " },
  { path: "examples/*/package.json", ruleId, reason },
  { path: "../examples/angular/package.json", ruleId, reason },
  { path: "./examples/angular/package.json", ruleId, reason },
  { path: "/examples/angular/package.json", ruleId, reason },
  { path: packagePath, ruleId: "", reason },
  { path: packagePath, ruleId, reason: true },
  null,
])("invalid suppression is reported and does not hide findings: %j", async (entry) => {
  const report = await analyze([entry]);
  expect(report.findings.filter((f) => f.ruleId === ruleId)).toHaveLength(2);
  expect(
    report.analysisWarnings.some(
      (w) => w.source === "package.json" && w.message.includes("entry ignored"),
    ),
  ).toBe(true);
});

test("malformed suppression container leaves all findings active", async () => {
  const report = await analyze({ path: packagePath, ruleId, reason });
  expect(report.findings.filter((f) => f.ruleId === ruleId)).toHaveLength(2);
  expect(report.analysisWarnings.some((w) => w.message.includes("must be an array"))).toBe(true);
});

test("unmatched path or rule cannot silence another finding", async () => {
  const report = await analyze([
    { path: "examples/missing/package.json", ruleId, reason },
    { path: packagePath, ruleId: "another-rule", reason },
  ]);
  expect(report.findings.filter((f) => f.ruleId === ruleId)).toHaveLength(2);
  expect(report.analysisWarnings.some((w) => w.kind === "refiner-effect")).toBe(false);
});
