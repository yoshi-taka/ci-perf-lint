import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "prefer-python-3-11";

async function findingsFor(matrix: string[], version: string) {
  const root = await dirs.create("apl-python-matrix-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    strategy:",
      "      matrix:",
      ...matrix,
      "    steps:",
      "      - uses: actions/setup-python@v5",
      "        with:",
      `          python-version: ${version}`,
      "      - run: pytest",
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

test("resolves matrix.python from the setup-python expression", async () => {
  const findings = await findingsFor(['        python: ["3.9", "3.10"]'], "${{ matrix.python }}");
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("3.9");
});

test("resolves a custom matrix.python-version key", async () => {
  const findings = await findingsFor(
    ['        python-version: ["3.9"]'],
    "${{ matrix.python-version }}",
  );
  expect(findings).toHaveLength(1);
});

test("resolves a custom matrix.py key", async () => {
  const findings = await findingsFor(['        py: ["3.9"]'], "${{ matrix.py }}");
  expect(findings).toHaveLength(1);
});

test("supports matrix bracket notation", async () => {
  const findings = await findingsFor(['        python: ["3.9"]'], "${{ matrix['python'] }}");
  expect(findings).toHaveLength(1);
});

test("mixed old and modern matrix versions remain compatibility coverage", async () => {
  const findings = await findingsFor(['        python: ["3.9", "3.12"]'], "${{ matrix.python }}");
  expect(findings).toEqual([]);
});

test("include entries under the same matrix key are detected", async () => {
  const findings = await findingsFor(
    ["        include:", '          - python: "3.9"'],
    "${{ matrix.python }}",
  );
  expect(findings).toHaveLength(1);
});
