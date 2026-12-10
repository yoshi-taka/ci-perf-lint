import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import { assertRuleTestReport, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());
const rule = { id: "reusable-workflow-missing-concurrency", severity: "warning" as const };
const group = { group: "checks", "cancel-in-progress": true };
const packageJson = { private: true, scripts: { build: "tsup src/index.ts", test: "vitest run" } };
const work = {
  "runs-on": "ubuntu-latest",
  steps: [{ run: "npm run build" }, { run: "npm run test" }],
};
const call = { uses: "./.github/workflows/client.yml" };
const pr = (extra: Record<string, unknown> = {}) => ({
  name: "Pull request checks",
  on: "pull_request",
  jobs: { client: call },
  ...extra,
});
const callee = (extra: Record<string, unknown> = {}) => ({
  on: "workflow_call",
  jobs: { verify: work },
  ...extra,
});

async function analyze(
  caller: Record<string, unknown> = pr(),
  target: Record<string, unknown> = callee(),
  extra: Record<string, unknown> = {},
) {
  const root = await tempDirs.create("apl-reusable-concurrency-");
  const sources = {
    ".github/workflows/pr.yml": caller,
    ".github/workflows/client.yml": target,
    "package.json": packageJson,
    ...extra,
  };
  await writeRepositoryFiles(
    root,
    Object.fromEntries(
      Object.entries(sources).map(([name, value]) => [
        name,
        name.endsWith(".json") ? JSON.stringify(value) : stringify(value),
      ]),
    ),
  );
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 100,
    workflowOnly: true,
    mode: "strict",
  });
  assertRuleTestReport(report, rule, "strict");
  expect(
    report.analysisWarnings.filter((warning) =>
      ["parser-error", "rule-error", "collector-error"].includes(warning.kind),
    ),
  ).toEqual([]);
  return report;
}
type Report = Awaited<ReturnType<typeof analyze>>;
const findings = (report: Report) =>
  report.findings.filter((finding) => finding.ruleId === rule.id);

describe(rule.id, () => {
  test("strict fixture warns at the PR call, with callee provenance and no edit", async () => {
    const report = await analyzeRepository({
      cwd: fixtures.reusableWorkflowMissingConcurrencyLike,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(report, rule, "strict");
    const matches = findings(report);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.location).toMatchObject({ path: ".github/workflows/pr.yml", line: 6 });
    expect(matches[0]?.source?.kind).toBe("composite");
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.edits).toBeUndefined();
    expect(matches[0]?.suggestion).toContain("PR caller");
    expect(matches[0]?.aiHandoff).toContain("shared callees");
  });

  test("workflow-level concurrency protects the fixture", async () => {
    const report = await analyzeRepository({
      cwd: fixtures.reusableWorkflowMissingConcurrencyOk,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(report, rule, "strict");
    expect(findings(report)).toEqual([]);
  });

  test("caller job and callee workflow concurrency each protect the invocation", async () => {
    expect(
      findings(await analyze(pr({ jobs: { client: { ...call, concurrency: group } } }))),
    ).toEqual([]);
    expect(findings(await analyze(pr(), callee({ concurrency: group })))).toEqual([]);
  });

  test("a protected leaf does not mask a separate unprotected heavy leaf", async () => {
    const report = await analyze(
      pr(),
      callee({
        jobs: { protected: { ...work, concurrency: group }, exposed: work },
      }),
    );
    expect(findings(report)).toHaveLength(1);
    expect(
      findings(
        await analyze(
          pr(),
          callee({
            jobs: { protected: { ...work, concurrency: group } },
          }),
        ),
      ),
    ).toEqual([]);
  });

  test("unrelated caller concurrency does not protect this call", async () => {
    const report = await analyze(
      pr({
        jobs: {
          client: call,
          observer: {
            "runs-on": "ubuntu-latest",
            concurrency: group,
            steps: [{ run: "echo ready" }],
          },
        },
      }),
    );
    expect(findings(report)).toHaveLength(1);
  });

  test("unsafe siblings suppress advice even when they have their own concurrency", async () => {
    const report = await analyze(
      pr(),
      callee({
        jobs: {
          verify: work,
          upload: {
            concurrency: group,
            "runs-on": "ubuntu-latest",
            steps: [{ run: "npm publish" }],
          },
        },
      }),
    );
    expect(findings(report)).toEqual([]);
  });

  test("opaque actions, report publication and hidden package hooks cause abstention", async () => {
    for (const uses of ["unknown/task@v1", "insightsengineering/coverage-action@v3"]) {
      expect(
        findings(
          await analyze(
            pr(),
            callee({
              jobs: { verify: { ...work, steps: [...work.steps, { uses }] } },
            }),
          ),
        ),
      ).toEqual([]);
    }
    expect(
      findings(
        await analyze(pr(), callee(), {
          "package.json": { scripts: { ...packageJson.scripts, prebuild: "npm publish" } },
        }),
      ),
    ).toEqual([]);
  });

  test("script names alone do not prove expensive work", async () => {
    const report = await analyze(pr(), callee(), {
      "package.json": { scripts: { build: "echo build", test: "printf tests" } },
    });
    expect(findings(report)).toEqual([]);
  });

  test("display commands cannot hide executed substitutions or external redirection", async () => {
    for (const run of ["echo $(npm publish)", "echo report > /external/report"]) {
      const report = await analyze(
        pr(),
        callee({
          jobs: { verify: { ...work, steps: [...work.steps, { run }] } },
        }),
      );
      expect(findings(report)).toEqual([]);
    }
  });

  test("publication and release roots are not cancellation targets", async () => {
    expect(findings(await analyze(pr({ name: "Release" })))).toEqual([]);
    expect(
      findings(
        await analyze(
          pr({
            jobs: {
              client: call,
              publish: {
                needs: "client",
                "runs-on": "ubuntu-latest",
                steps: [{ run: "npm publish" }],
              },
            },
          }),
        ),
      ),
    ).toEqual([]);
  });

  test.each([
    { pull_request: { types: ["opened"] } },
    { pull_request_target: null },
    { push: null },
  ])("only PR updates qualify: %j", async (on) => {
    expect(findings(await analyze(pr({ on })))).toEqual([]);
  });

  test("event-specific conditions and input/matrix calls are unknown", async () => {
    for (const extra of [
      { if: "github.event_name == 'push'" },
      { if: false },
      { if: "${{ false }}" },
      { with: { mode: "test" } },
      { strategy: { matrix: { node: [20, 22] } } },
    ]) {
      expect(findings(await analyze(pr({ jobs: { client: { ...call, ...extra } } })))).toEqual([]);
    }
  });

  test("change-filter output conditions still identify potential PR validation", async () => {
    const report = await analyze(
      pr({
        jobs: {
          changes: { "runs-on": "ubuntu-latest", steps: [{ run: "echo changed" }] },
          client: { ...call, needs: "changes", if: "needs.changes.outputs.client == 'true'" },
        },
      }),
    );
    expect(findings(report)).toHaveLength(1);
  });

  test("existing workflow-level missing-concurrency is not duplicated", async () => {
    const report = await analyze(pr({ name: "CI" }));
    expect(
      report.findings.filter((finding) => finding.ruleId === "missing-concurrency"),
    ).toHaveLength(1);
    expect(findings(report)).toEqual([]);
  });

  test("distinct caller jobs remain separate diagnostics", async () => {
    const report = await analyze(pr({ jobs: { first: call, second: call } }));
    expect(findings(report)).toHaveLength(2);
    expect(new Set(findings(report).map((finding) => finding.location.line)).size).toBe(2);
  });

  test("nested safe work is traced without changing the callee", async () => {
    const report = await analyze(
      pr(),
      callee({
        jobs: { child: { uses: "./.github/workflows/leaf.yml" } },
      }),
      { ".github/workflows/leaf.yml": callee() },
    );
    expect(findings(report)).toHaveLength(1);
    expect(findings(report)[0]?.message).toContain("leaf.yml");
    const source = findings(report)[0]?.source;
    expect(source?.kind).toBe("composite");
    if (source?.kind === "composite") {
      expect(source.sources).toHaveLength(3);
    }
  });

  test("nested call protection applies only to that branch", async () => {
    const report = await analyze(
      pr(),
      callee({
        jobs: { child: { uses: "./.github/workflows/leaf.yml", concurrency: group } },
      }),
      { ".github/workflows/leaf.yml": callee() },
    );
    expect(findings(report)).toEqual([]);
  });

  test("unknown or external descendants make the whole call unknown", async () => {
    for (const uses of [
      "./.github/workflows/missing.yml",
      "owner/repo/.github/workflows/opaque.yml@main",
    ]) {
      const report = await analyze(
        pr(),
        callee({
          jobs: { verify: work, child: { uses, concurrency: group } },
        }),
      );
      expect(findings(report)).toEqual([]);
    }
  });

  test("cycles and depth-truncated subtrees never supply safety evidence", async () => {
    expect(
      findings(
        await analyze(
          pr(),
          callee({
            jobs: { verify: work, child: { uses: "./.github/workflows/client.yml" } },
          }),
        ),
      ),
    ).toEqual([]);
    const mid = callee({ jobs: { child: { uses: "./.github/workflows/leaf.yml" } } });
    const top = callee({ jobs: { child: { uses: "./.github/workflows/mid.yml" } } });
    expect(
      findings(
        await analyze(pr(), top, {
          ".github/workflows/mid.yml": mid,
          ".github/workflows/leaf.yml": callee(),
        }),
      ),
    ).toHaveLength(1);
    expect(
      findings(
        await analyze(pr(), top, {
          ".github/workflows/mid.yml": mid,
          ".github/workflows/leaf.yml": callee({
            jobs: { verify: work, child: { uses: "./.github/workflows/beyond.yml" } },
          }),
          ".github/workflows/beyond.yml": callee(),
        }),
      ),
    ).toEqual([]);
  });
});
