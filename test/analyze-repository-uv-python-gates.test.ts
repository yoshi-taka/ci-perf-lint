import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

async function scan(files: Record<string, string>) {
  const root = await dirs.create("apl-uv-python-gates-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  const ids = report.findings.map((finding) => finding.ruleId);
  return { report, ids };
}

const uvWorkflow = [
  "name: ci",
  "on: push",
  "jobs:",
  "  typecheck:",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - uses: actions/checkout@v4",
  "      - uses: astral-sh/setup-uv@v6",
  "      - run: uv sync",
  "      - run: uv run mypy src",
  "",
].join("\n");

test("uv-only workflows keep python-heavy mypy diagnostics", async () => {
  const { ids } = await scan({
    ".github/workflows/ci.yml": uvWorkflow,
    "pyproject.toml": [
      "[project]",
      'name = "app"',
      'requires-python = ">=3.12"',
      "dependencies = [",
      '  "pandas==1.5.0",',
      '  "mypy==1.12.0",',
      "]",
      "",
    ].join("\n"),
  });

  expect(ids).toContain("avoid-mypy-production-bundle");
  expect(ids).toContain("prefer-mypy-performance-milestone");
  expect(ids).toContain("consider-mypy-2-upgrade");
});

test("setup-python and pip evidence still activates python diagnostics", async () => {
  const { ids } = await scan({
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  typecheck:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/setup-python@v5",
      "      - run: pip install mypy==1.12.0",
      "      - run: mypy src",
      "",
    ].join("\n"),
    "pyproject.toml": '[project]\nname = "app"\nrequires-python = ">=3.12"\n',
    "requirements.txt": "mypy==1.12.0\n",
  });

  expect(ids).toContain("consider-mypy-2-upgrade");
  expect(ids).toContain("prefer-mypy-performance-milestone");
});
