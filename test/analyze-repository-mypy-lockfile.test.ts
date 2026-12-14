import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const workflow = [
  "name: ci",
  "on: push",
  "jobs:",
  "  typecheck:",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - uses: actions/setup-python@v5",
  "      - uses: astral-sh/setup-uv@v6",
  "      - run: uv sync",
  "      - run: uv run mypy src",
  "",
].join("\n");

async function findingsFor(files: Record<string, string>) {
  const root = await dirs.create("apl-mypy-lockfile-");
  await writeRepositoryFiles(root, { ".github/workflows/ci.yml": workflow, ...files });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings;
}

const pyprojectWithRange = [
  "[project]",
  'name = "app"',
  'requires-python = ">=3.12"',
  "",
  "[dependency-groups]",
  'dev = ["mypy>=1.12"]',
  "",
].join("\n");

const uvLockWithMypy = (version: string) =>
  [
    "version = 1",
    "",
    "[[package]]",
    'name = "mypy"',
    `version = "${version}"`,
    'source = { registry = "https://pypi.org/simple" }',
    "",
  ].join("\n");

test("uv.lock resolves the installed mypy version ahead of range declarations", async () => {
  const findings = await findingsFor({
    "pyproject.toml": pyprojectWithRange,
    "uv.lock": uvLockWithMypy("2.4.0"),
  });
  const ids = findings.map((finding) => finding.ruleId);
  expect(ids).not.toContain("consider-mypy-2-upgrade");
  expect(ids).not.toContain("prefer-mypy-performance-milestone");
  expect(ids.filter((id) => id === "prefer-mypy-num-workers")).toHaveLength(1);
});

test("a range without a lockfile is not reported as an installed version", async () => {
  const findings = await findingsFor({ "pyproject.toml": pyprojectWithRange });
  const ids = findings.map((finding) => finding.ruleId);
  expect(ids).not.toContain("consider-mypy-2-upgrade");
  expect(ids).not.toContain("prefer-mypy-performance-milestone");
  expect(ids).not.toContain("prefer-mypy-num-workers");
  expect(findings.some((finding) => finding.message.includes("mypy 1.12"))).toBe(false);
});

test("lockfile evidence wins even over an exact declaration", async () => {
  const findings = await findingsFor({
    "pyproject.toml":
      '[project]\nname = "app"\nrequires-python = ">=3.12"\ndependencies = ["mypy==1.12.0"]\n',
    "uv.lock": uvLockWithMypy("2.4.0"),
  });
  expect(findings.some((finding) => finding.ruleId === "consider-mypy-2-upgrade")).toBe(false);
});

test("poetry.lock exact pins remain installed evidence", async () => {
  const findings = await findingsFor({
    "pyproject.toml": pyprojectWithRange,
    "poetry.lock": [
      "[[package]]",
      'name = "mypy"',
      'version = "1.20.0"',
      'description = "Optional static typing"',
      "",
      "[[package]]",
      'name = "pandas"',
      'version = "2.2.0"',
      "",
    ].join("\n"),
  });
  const upgrade = findings.find((finding) => finding.ruleId === "consider-mypy-2-upgrade");
  expect(upgrade?.message).toContain("1.20.0");
  expect(upgrade?.location.path).toBe("poetry.lock");
});
