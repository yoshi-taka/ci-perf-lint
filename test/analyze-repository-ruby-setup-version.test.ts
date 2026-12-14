import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "prefer-ruby-3-yjit";

async function findingsFor(repositoryVersion: string, setupStep: string) {
  const root = await dirs.create("apl-ruby-setup-version-");
  await writeRepositoryFiles(root, {
    ".ruby-version": `${repositoryVersion}\n`,
    Gemfile: 'source "https://rubygems.org"\ngem "rails", "7.1.5"\n',
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      ...setupStep.split("\n").map((line) => `      ${line}`),
      "      - run: bundle exec rspec",
      "",
    ].join("\n"),
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test("setup-ruby 3.4 overrides a repository 3.2 pin", async () => {
  const findings = await findingsFor(
    "3.2.3",
    ["- uses: ruby/setup-ruby@v1", "  with:", "    ruby-version: 3.4.1"].join("\n"),
  );
  expect(findings).toEqual([]);
});

test("setup-ruby 3.2 overrides a repository 3.4 pin", async () => {
  const findings = await findingsFor(
    "3.4.1",
    ["- uses: ruby/setup-ruby@v1", "  with:", "    ruby-version: 3.2.3"].join("\n"),
  );
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("3.2.3");
  expect(findings[0]?.aiHandoff).toContain("3.2.3");
});

test("a job without a ruby version falls back to the repository pin", async () => {
  const findings = await findingsFor("3.2.3", "- uses: ruby/setup-ruby@v1");
  expect(findings).toHaveLength(1);
});

test("ruby-version-file falls back to the repository pin", async () => {
  const findings = await findingsFor(
    "3.2.3",
    ["- uses: ruby/setup-ruby@v1", "  with:", "    ruby-version-file: .ruby-version"].join("\n"),
  );
  expect(findings).toHaveLength(1);
});

test("a dynamic ruby-version is treated conservatively", async () => {
  const findings = await findingsFor(
    "3.2.3",
    ["- uses: ruby/setup-ruby@v1", "  with:", "    ruby-version: ${{ matrix.ruby }}"].join("\n"),
  );
  expect(findings).toEqual([]);
});
