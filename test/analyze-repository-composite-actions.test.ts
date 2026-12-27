import { afterEach, describe, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const options = { targetPath: ".", topCount: 100, mode: "strict" as const };

async function analyze(files: Record<string, string>) {
  const root = await tempDirs.create("apl-composite-");
  await writeRepositoryFiles(root, files);
  return analyzeRepository({ cwd: root, ...options });
}

const callerWorkflow = `name: CI
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ./.github/actions/setup
`;

const offendingComposite = `name: setup
runs:
  using: composite
  steps:
    - uses: actions/cache@v4
      with:
        path: node_modules
        key: node-modules-\${{ hashFiles('package-lock.json') }}
    - run: npm ci
      shell: bash
`;

describe("composite action expansion", () => {
  test("audits steps of a referenced local composite action at its own location", async () => {
    const report = await analyze({
      ".github/workflows/ci.yml": callerWorkflow,
      ".github/actions/setup/action.yml": offendingComposite,
    });

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "node-modules-cache-with-npm-ci",
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.location.path).toBe(".github/actions/setup/action.yml");
    expect(findings[0]?.location.line).toBe(7);
  });

  test("expands nested composite actions", async () => {
    const report = await analyze({
      ".github/workflows/ci.yml": callerWorkflow,
      ".github/actions/setup/action.yml": `name: setup
runs:
  using: composite
  steps:
    - uses: ./.github/actions/inner
`,
      ".github/actions/inner/action.yml": offendingComposite,
    });

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "node-modules-cache-with-npm-ci",
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.location.path).toBe(".github/actions/inner/action.yml");
  });

  test("terminates on a composite action cycle", async () => {
    const report = await analyze({
      ".github/workflows/ci.yml": callerWorkflow,
      ".github/actions/setup/action.yml": `name: setup
runs:
  using: composite
  steps:
    - uses: ./.github/actions/inner
`,
      ".github/actions/inner/action.yml": `name: inner
runs:
  using: composite
  steps:
    - uses: ./.github/actions/setup
`,
    });

    expect(report.workflowCount).toBe(1);
  });

  test("deduplicates the same composite location across callers", async () => {
    const report = await analyze({
      ".github/workflows/a.yml": callerWorkflow,
      ".github/workflows/b.yml": callerWorkflow,
      ".github/actions/setup/action.yml": offendingComposite,
    });

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "node-modules-cache-with-npm-ci",
    );
    expect(findings).toHaveLength(1);
  });

  test("expands repository-local $/ action references", async () => {
    const report = await analyze({
      ".github/workflows/ci.yml": callerWorkflow.replace(
        "./.github/actions/setup",
        "$/.github/actions/setup",
      ),
      ".github/actions/setup/action.yml": offendingComposite,
    });

    const findings = report.findings.filter(
      (finding) => finding.ruleId === "node-modules-cache-with-npm-ci",
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.location.path).toBe(".github/actions/setup/action.yml");
  });

  test("does not expand a non-composite action", async () => {
    const report = await analyze({
      ".github/workflows/ci.yml": callerWorkflow,
      ".github/actions/setup/action.yml": `name: setup
runs:
  using: node20
  main: index.js
`,
    });

    expect(
      report.findings.filter((finding) => finding.ruleId === "node-modules-cache-with-npm-ci"),
    ).toHaveLength(0);
  });

  test("does not expand external actions", async () => {
    const report = await analyze({
      ".github/workflows/ci.yml": callerWorkflow.replace(
        "./.github/actions/setup",
        "some-org/setup@v1",
      ),
      ".github/actions/setup/action.yml": offendingComposite,
    });

    expect(
      report.findings.filter((finding) => finding.ruleId === "node-modules-cache-with-npm-ci"),
    ).toHaveLength(0);
  });

  test("rejects a path that escapes the repository", async () => {
    const report = await analyze({
      ".github/workflows/ci.yml": callerWorkflow.replace(
        "./.github/actions/setup",
        "./../../outside",
      ),
    });

    expect(report.workflowCount).toBe(1);
  });
});
