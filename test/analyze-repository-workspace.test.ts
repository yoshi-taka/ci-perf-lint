import { afterEach, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { applySuggestedEdits } from "../src/fix-engine.ts";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const workflow = [
  "name: CI",
  "on: push",
  "jobs:",
  "  build:",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - run: docker build --no-cache .",
].join("\n");

test("a workspace parent analyses each nested repository separately", async () => {
  const cwd = await tempDirs.create("apl-workspace-");
  await writeRepositoryFiles(cwd, {
    "service-a/.git/HEAD": "ref: refs/heads/main\n",
    "service-a/.github/workflows/ci.yml": workflow,
    "service-b/.git/HEAD": "ref: refs/heads/main\n",
    "service-b/.github/workflows/ci.yml": workflow,
  });

  const report = await analyzeRepository({
    cwd,
    targetPath: ".",
    mode: "strict",
    topCount: 100,
  });

  expect(report.targetPath).toBe(cwd);
  expect(report.workflowCount).toBe(2);
  expect(
    report.analysisWarnings.some((warning) => warning.message.includes("nested repositories")),
  ).toBe(true);
  const paths = report.findings
    .filter((finding) => finding.ruleId === "docker-build-cache-disabled-in-ci")
    .map((finding) => finding.location.path)
    .sort();
  expect(paths).toEqual([
    "service-a/.github/workflows/ci.yml",
    "service-b/.github/workflows/ci.yml",
  ]);
});

test("workspace fixes keep the child repository prefix", async () => {
  const cwd = await tempDirs.create("apl-workspace-fix-");
  const dockerWorkflow = [
    "name: CI",
    "on: push",
    "jobs:",
    "  build:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: docker/build-push-action@v6",
    "        with:",
    "          cache-to: type=gha,scope=app",
    "",
  ].join("\n");
  const parentWorkflow = "name: parent\non: push\njobs: {}\n";
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": parentWorkflow,
    "service-a/.git/HEAD": "ref: refs/heads/main\n",
    "service-a/.github/workflows/ci.yml": dockerWorkflow,
    "service-b/.git/HEAD": "ref: refs/heads/main\n",
    "service-b/.github/workflows/ci.yml": dockerWorkflow,
  });

  const report = await analyzeRepository({ cwd, targetPath: ".", mode: "strict", topCount: 100 });
  const edits = report.findings
    .filter((finding) => finding.ruleId === "docker-cache-export-without-import")
    .flatMap((finding) => finding.edits ?? []);

  expect(edits.map((edit) => edit.path).sort()).toEqual([
    "service-a/.github/workflows/ci.yml",
    "service-b/.github/workflows/ci.yml",
  ]);

  await applySuggestedEdits(report.findings, cwd, { write: true });
  expect(await readFile(path.join(cwd, "service-a/.github/workflows/ci.yml"), "utf8")).toContain(
    "cache-from: type=gha,scope=app",
  );
  expect(await readFile(path.join(cwd, "service-b/.github/workflows/ci.yml"), "utf8")).toContain(
    "cache-from: type=gha,scope=app",
  );
  expect(await readFile(path.join(cwd, ".github/workflows/ci.yml"), "utf8")).toBe(parentWorkflow);
});

test("a git repository is not split into child repositories", async () => {
  const cwd = await tempDirs.create("apl-workspace-repo-");
  await writeRepositoryFiles(cwd, {
    ".git/HEAD": "ref: refs/heads/main\n",
    ".github/workflows/ci.yml": workflow,
    "nested/.git/HEAD": "ref: refs/heads/main\n",
    "nested/.github/workflows/ci.yml": workflow,
  });

  const report = await analyzeRepository({
    cwd,
    targetPath: ".",
    mode: "strict",
    topCount: 100,
  });

  expect(report.workflowCount).toBe(1);
  expect(report.findings.some((finding) => finding.location.path.startsWith("nested/"))).toBe(
    false,
  );
});
