import { afterEach, describe, expect, test } from "bun:test";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const rule = {
  id: "disable-spotlight-indexing-on-hosted-macos",
  severity: "warning" as const,
};

const tempDirs = createTempDirTracker();

afterEach(async () => {
  await tempDirs.cleanup();
});

function reportForFixture(cwd: string) {
  return analyzeRepositoryForRule({ cwd, targetPath: ".", topCount: 20 }, rule);
}

function ruleMessages(report: Awaited<ReturnType<typeof reportForFixture>>): string[] {
  return report.findings
    .filter((finding) => finding.ruleId === rule.id)
    .map((finding) => finding.message);
}

describe("disable-spotlight-indexing-on-hosted-macos", () => {
  test("warns for hosted macOS jobs with executable work and no mitigation", async () => {
    const report = await reportForFixture(fixtures.macosSpotlightIndexingLike);
    const messages = ruleMessages(report);

    expect(report.workflowCount).toBe(1);
    expect(messages.some((message) => message.includes('Job "build"'))).toBe(true);
    expect(messages.some((message) => message.includes('Job "printed_mitigation"'))).toBe(true);
    expect(messages.some((message) => message.includes('Job "disabled_mitigation"'))).toBe(true);
    expect(messages.some((message) => message.includes('Job "ubuntu_build"'))).toBe(false);
    expect(messages.some((message) => message.includes('Job "macos_container"'))).toBe(false);
    expect(messages.some((message) => message.includes('Job "no_executable_work"'))).toBe(false);
    expect(
      report.findings
        .filter((finding) => finding.ruleId === rule.id)
        .every((finding) => finding.severity === "warning"),
    ).toBe(true);
  });

  test("does not warn when Spotlight is disabled or needed", async () => {
    const report = await reportForFixture(fixtures.macosSpotlightIndexingOk);
    expect(report.findings.some((finding) => finding.ruleId === rule.id)).toBe(false);
  });

  test("expands matrix includes to find hosted macOS legs", async () => {
    const cwd = await tempDirs.create("apl-spotlight-matrix-");
    await writeRepositoryFiles(cwd, {
      ".github/workflows/ci.yml": [
        "name: matrix",
        "on: push",
        "jobs:",
        "  build:",
        "    strategy:",
        "      matrix:",
        "        include:",
        "          - runner: ubuntu-latest",
        "          - runner: macos-latest",
        "    runs-on: ${{ matrix.runner }}",
        "    steps:",
        "      - run: swift build",
        "  disabled:",
        "    strategy:",
        "      matrix:",
        "        include:",
        "          - runner: macos-latest",
        "          - runner: ubuntu-latest",
        "    runs-on: ${{ matrix.runner }}",
        "    steps:",
        "      - run: sudo mdutil -a -i off",
        "      - run: swift build",
        "  linux_only:",
        "    strategy:",
        "      matrix:",
        "        os: [ubuntu-latest, ubuntu-24.04-arm]",
        "    runs-on: ${{ matrix.os }}",
        "    steps:",
        "      - run: echo linux",
        "",
      ].join("\n"),
    });

    const report = await analyzeRepositoryForRule({ cwd, targetPath: ".", topCount: 20 }, rule);
    const messages = ruleMessages(report);

    expect(messages.some((message) => message.includes('Job "build"'))).toBe(true);
    expect(messages.some((message) => message.includes('Job "disabled"'))).toBe(false);
    expect(messages.some((message) => message.includes('Job "linux_only"'))).toBe(false);
  });

  test("mdutil -X alone does not count as disabling indexing", async () => {
    const cwd = await tempDirs.create("apl-spotlight-");
    await writeRepositoryFiles(cwd, {
      ".github/workflows/ci.yml": [
        "name: indexing",
        "on: pull_request",
        "jobs:",
        "  erase_only:",
        "    runs-on: macos-15",
        "    steps:",
        "      - run: sudo mdutil -X /",
        "      - run: xcodebuild -scheme App build",
        "  disabled:",
        "    runs-on: macos-15",
        "    steps:",
        "      - run: sudo mdutil -a -i off",
        "      - run: xcodebuild -scheme App build",
        "",
      ].join("\n"),
    });

    const report = await analyzeRepositoryForRule({ cwd, targetPath: ".", topCount: 20 }, rule);
    const messages = ruleMessages(report);

    expect(messages.some((message) => message.includes('Job "erase_only"'))).toBe(true);
    expect(messages.some((message) => message.includes('Job "disabled"'))).toBe(false);
  });

  test("a mitigation after the first work step does not suppress the warning", async () => {
    const cwd = await tempDirs.create("apl-spotlight-");
    await writeRepositoryFiles(cwd, {
      ".github/workflows/ci.yml": [
        "name: ordering",
        "on: pull_request",
        "jobs:",
        "  late_disable:",
        "    runs-on: macos-15",
        "    steps:",
        "      - run: xcodebuild -scheme App build",
        "      - run: sudo mdutil -a -i off",
        "  disable_first:",
        "    runs-on: macos-15",
        "    steps:",
        "      - run: sudo mdutil -a -i off",
        "      - run: xcodebuild -scheme App build",
        "",
      ].join("\n"),
    });

    const report = await analyzeRepositoryForRule({ cwd, targetPath: ".", topCount: 20 }, rule);
    const messages = ruleMessages(report);

    expect(messages.some((message) => message.includes('Job "late_disable"'))).toBe(true);
    expect(messages.some((message) => message.includes('Job "disable_first"'))).toBe(false);
  });
});
