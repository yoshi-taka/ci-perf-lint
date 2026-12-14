import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "pdm-without-use-uv";

function project(name: string): string {
  return `[project]\nname = "${name}"\nrequires-python = ">=3.12"\n`;
}

const rootPyproject = [
  project("root"),
  "[tool.uv.workspace]",
  'members = ["backend", "other"]',
  "",
].join("\n");

async function scan(workflow: string, files: Record<string, string>) {
  const root = await dirs.create("apl-pdm-workspace-uv-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": workflow,
    "pyproject.toml": rootPyproject,
    "backend/pyproject.toml": project("backend"),
    "backend/pdm.lock": '[[package]]\nname = "pandas"\nversion = "2.0.0"\n',
    "other/pyproject.toml": project("other"),
    ...files,
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function workflowWithStep(step: string): string {
  return [
    "name: ci",
    "on: push",
    "jobs:",
    "  test:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: actions/checkout@v4",
    `      ${step}`,
    "",
  ].join("\n");
}

test("workspace child accepts PDM_USE_UV from a backend working directory", async () => {
  const findings = await scan(
    workflowWithStep(
      [
        "- run: pdm install",
        "        working-directory: backend",
        "        env:",
        "          PDM_USE_UV: true",
      ].join("\n"),
    ),
    {},
  );
  expect(findings).toEqual([]);
});

test("workspace child accepts a local pdm config use_uv write", async () => {
  const findings = await scan(
    workflowWithStep(
      [
        "- run: |",
        "          pdm config --local use_uv true",
        "          pdm install",
        "        working-directory: backend",
      ].join("\n"),
    ),
    {},
  );
  expect(findings).toEqual([]);
});

test("another project's PDM_USE_UV does not suppress the backend warning", async () => {
  const findings = await scan(
    [
      "name: ci",
      "on: push",
      "jobs:",
      "  other:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - run: pdm install",
      "        working-directory: other",
      "        env:",
      "          PDM_USE_UV: true",
      "  backend:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - run: pdm install",
      "        working-directory: backend",
      "",
    ].join("\n"),
    {},
  );
  expect(findings.length).toBeGreaterThan(0);
  expect(findings.every((finding) => finding.message.includes("backend"))).toBe(true);
});

test("root project keeps its previous PDM_USE_UV detection", async () => {
  const findings = await scan(
    workflowWithStep(
      ["- run: pdm install", "        env:", "          PDM_USE_UV: true"].join("\n"),
    ),
    { "pdm.lock": '[[package]]\nname = "pandas"\nversion = "2.0.0"\n' },
  );
  expect(findings.filter((finding) => finding.message.includes("Repository"))).toEqual([]);
});
