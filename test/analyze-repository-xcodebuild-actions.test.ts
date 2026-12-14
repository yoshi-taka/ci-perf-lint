import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "prefer-tuist-test-over-xcodebuild";

async function findingsFor(commands: string[]) {
  const root = await dirs.create("apl-xcodebuild-actions-");
  await writeRepositoryFiles(root, {
    "Project.swift": 'let project = Project(name: "App")\n',
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  test:",
      "    runs-on: macos-14",
      "    steps:",
      "      - uses: actions/checkout@v4",
      "      - run: tuist generate",
      ...commands.map((command) => `      - run: ${command}`),
      "",
    ].join("\n"),
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "exploratory",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test("a scheme named test is not a test action", async () => {
  expect(await findingsFor(["xcodebuild -scheme test build"])).toEqual([]);
});

test("tuist xcodebuild build does not hide a later raw xcodebuild test", async () => {
  const findings = await findingsFor([
    "tuist xcodebuild -scheme test build",
    "xcodebuild test -scheme App",
  ]);
  expect(findings).toHaveLength(1);
});

test("a raw xcodebuild test action is still detected", async () => {
  expect(await findingsFor(["xcodebuild test -scheme App"])).toHaveLength(1);
});

test("test action after value options is still detected", async () => {
  const findings = await findingsFor([
    "xcodebuild -workspace App.xcworkspace -destination 'platform=iOS Simulator,name=iPhone 15' test -scheme App",
  ]);
  expect(findings).toHaveLength(1);
});

test("tuist test is a replacement", async () => {
  expect(await findingsFor(["tuist test"])).toEqual([]);
});

test("tuist xcodebuild test is a replacement", async () => {
  expect(await findingsFor(["tuist xcodebuild test"])).toEqual([]);
});

test("test-without-building keeps its previous non-test behavior", async () => {
  expect(await findingsFor(["xcodebuild test-without-building -scheme App"])).toEqual([]);
});
