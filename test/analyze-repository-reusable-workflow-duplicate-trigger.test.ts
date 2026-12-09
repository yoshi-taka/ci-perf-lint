import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import { assertRuleTestReport, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());
const rule = { id: "reusable-workflow-duplicate-trigger", severity: "warning" as const };
const push = { push: { branches: ["main"] } };
const heavyJob = {
  "runs-on": "ubuntu-latest",
  steps: [{ run: "npm ci" }, { run: "npm run build" }, { run: "npm test" }],
};

async function analyze(files: Record<string, unknown>, targetPath = ".") {
  const root = await tempDirs.create("apl-reusable-double-trigger-");
  await writeRepositoryFiles(
    root,
    Object.fromEntries(Object.entries(files).map(([name, value]) => [name, stringify(value)])),
  );
  const report = await analyzeRepository({
    cwd: root,
    targetPath,
    topCount: 100,
    workflowOnly: true,
    mode: "strict",
  });
  assertRuleTestReport(report, rule, "strict");
  return report;
}

function caller(
  jobs: Record<string, unknown> = { build: { uses: "./.github/workflows/build.yml" } },
) {
  return { on: push, jobs };
}

function callee(extra: Record<string, unknown> = {}) {
  return { on: { ...push, workflow_call: null }, jobs: { verify: heavyJob }, ...extra };
}

describe(rule.id, () => {
  test.each([
    "docker logs build",
    "docker inspect build",
    "jest --version tests",
    "npm run build --help",
  ])("does not confuse display/log command arguments with work: %s", async (run) => {
    const report = await analyze({
      ".github/workflows/release.yml": caller(),
      ".github/workflows/build.yml": callee({
        jobs: { build: { "runs-on": "ubuntu-latest", steps: [{ run }] } },
      }),
    });
    expect(report.findings.filter((finding) => finding.ruleId === rule.id)).toEqual([]);
  });
  test("registered strict warning points at caller and includes callee provenance", async () => {
    const report = await analyzeRepository({
      cwd: fixtures.reusableWorkflowDuplicateTriggerLike,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(report, rule, "strict");
    const findings = report.findings.filter((finding) => finding.ruleId === rule.id);
    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.severity).toBe("warning");
    expect(finding.location.path).toBe(".github/workflows/release.yml");
    expect(finding.location.line).toBe(7);
    expect(finding.source?.kind).toBe("composite");
    if (finding.source?.kind === "composite") {
      expect(finding.source.sources).toHaveLength(2);
      expect(
        finding.source.sources.map((source) =>
          source.kind === "workflow" ? source.workflowPath : source.kind,
        ),
      ).toEqual([".github/workflows/release.yml", ".github/workflows/build.yml"]);
    }
    expect(finding.edits).toBeUndefined();
  });

  test("fixture with disjoint literal branches does not warn", async () => {
    const report = await analyzeRepository({
      cwd: fixtures.reusableWorkflowDuplicateTriggerOk,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(report, rule, "strict");
    expect(report.findings.filter((finding) => finding.ruleId === rule.id)).toEqual([]);
  });

  test("different callers are not deduplicated by their shared callee location", async () => {
    const report = await analyze({
      ".github/workflows/release.yml": caller(),
      ".github/workflows/other.yml": caller(),
      ".github/workflows/build.yml": callee(),
    });
    const findings = report.findings.filter((finding) => finding.ruleId === rule.id);
    expect(findings).toHaveLength(2);
    expect(findings.map((finding) => finding.location.path).sort()).toEqual([
      ".github/workflows/other.yml",
      ".github/workflows/release.yml",
    ]);
  });

  test("distinct call jobs remain distinct caller-specific findings", async () => {
    const report = await analyze({
      ".github/workflows/release.yml": caller({
        first: { uses: "./.github/workflows/build.yml" },
        second: { uses: "./.github/workflows/build.yml" },
      }),
      ".github/workflows/build.yml": callee(),
    });
    const findings = report.findings.filter((finding) => finding.ruleId === rule.id);
    expect(findings).toHaveLength(2);
    expect(new Set(findings.map((finding) => finding.location.line)).size).toBe(2);
  });

  test("callee's standalone diagnostics are not rerun or duplicated", async () => {
    const build = callee({
      jobs: {
        verify: {
          "runs-on": "ubuntu-latest",
          steps: [
            {
              uses: "actions/cache@v4",
              with: { path: "node_modules", key: "dependencies" },
            },
            { run: "npm ci" },
            { run: "npm test" },
          ],
        },
      },
    });
    const standalone = await analyze({ ".github/workflows/build.yml": build });
    const withCaller = await analyze({
      ".github/workflows/build.yml": build,
      ".github/workflows/release.yml": caller(),
    });
    const existing = (report: typeof standalone) =>
      report.findings.filter((finding) => finding.ruleId === "node-modules-cache-with-npm-ci");
    expect(existing(standalone)).toHaveLength(1);
    expect(existing(withCaller)).toEqual(existing(standalone));
  });

  test("an unparsed callee is not read just to resolve the call", async () => {
    const report = await analyze(
      {
        ".github/workflows/release.yml": caller(),
        ".github/workflows/build.yml": callee(),
      },
      ".github/workflows/release.yml",
    );
    expect(report.workflowCount).toBe(1);
    expect(report.findings.filter((finding) => finding.ruleId === rule.id)).toEqual([]);
  });

  test("PR-only reuse with intentionally partitioned branch filters does not warn", async () => {
    const report = await analyze({
      ".github/workflows/release.yml": {
        on: { pull_request: { branches: ["main"] } },
        jobs: { build: { uses: "./.github/workflows/build.yml" } },
      },
      ".github/workflows/build.yml": callee({
        on: { workflow_call: null, pull_request: { "branches-ignore": ["main"] } },
      }),
    });
    expect(report.findings.filter((finding) => finding.ruleId === rule.id)).toEqual([]);
  });

  test("unrelated PR-failure jobs do not hide unconditional duplicated work", async () => {
    const report = await analyze({
      ".github/workflows/release.yml": caller(),
      ".github/workflows/build.yml": callee({
        jobs: {
          verify: heavyJob,
          comment: {
            if: "failure() && github.event_name == 'pull_request'",
            "runs-on": "ubuntu-latest",
            steps: [{ run: "echo report" }],
          },
        },
      }),
    });
    expect(report.findings.filter((finding) => finding.ruleId === rule.id)).toHaveLength(1);
  });
});
