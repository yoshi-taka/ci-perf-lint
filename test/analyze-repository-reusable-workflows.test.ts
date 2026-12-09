import { afterEach, describe, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const callee = `on:
  workflow_call:
jobs:
  install:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/cache@v4
        with:
          path: node_modules
          key: dependencies
      - run: npm ci
`;

describe("reusable workflow graph integration", () => {
  test("preserves standalone findings without rerunning callee rules for each caller", async () => {
    const root = await tempDirs.create("apl-reusable-");
    await writeRepositoryFiles(root, { ".github/workflows/install.yml": callee });
    const options = { cwd: root, targetPath: ".", topCount: 100, workflowOnly: true };
    const before = await analyzeRepository(options);
    await writeRepositoryFiles(root, {
      ".github/workflows/ci.yml": `on: push
jobs:
  first:
    uses: ./.github/workflows/install.yml
  second:
    uses: ./.github/workflows/install.yml
    strategy:
      matrix:
        node: [20, 22]
`,
    });
    const after = await analyzeRepository(options);
    const findings = (report: typeof after) =>
      report.findings.filter((finding) => finding.ruleId === "node-modules-cache-with-npm-ci");
    expect(findings(before)).toHaveLength(1);
    expect(findings(after)).toEqual(findings(before));
    expect(after.workflowCount).toBe(2);
    expect(after.analysisWarnings.filter((warning) => warning.kind === "rule-error")).toEqual([]);
  });

  test("cycles remain metadata, not warnings or expanded jobs", async () => {
    const root = await tempDirs.create("apl-reusable-cycle-");
    await writeRepositoryFiles(root, {
      ".github/workflows/a.yml": `on: workflow_call
jobs:
  call:
    uses: ./.github/workflows/b.yml
`,
      ".github/workflows/b.yml": `on: workflow_call
jobs:
  call:
    uses: ./.github/workflows/a.yml
`,
    });
    const report = await analyzeRepository({
      cwd: root,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
    });
    expect(report.workflowCount).toBe(2);
    expect(report.analysisWarnings.filter((warning) => warning.kind !== "workflow-only")).toEqual(
      [],
    );
  });
});
