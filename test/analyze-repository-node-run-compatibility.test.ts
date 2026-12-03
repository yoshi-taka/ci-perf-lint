import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(() => dirs.cleanup());
const id = "prefer-node-run-over-npm-run";
const scripts = { a: "npm run b", b: "echo b" };

async function scan(packageJson: unknown, files: Record<string, string> = {}) {
  const cwd = await dirs.create("apl-node-run-compatibility-");
  await writeRepositoryFiles(cwd, {
    "package.json":
      typeof packageJson === "string" ? packageJson : JSON.stringify(packageJson, null, 2),
    ...files,
  });
  return analyzeRepository({ cwd, targetPath: ".", mode: "strict", topCount: 1000 });
}

test.each(["18", ">=18", ">=20.19.0 || >=22.12.0", "^20 || ^22", "*", "<22"])(
  "does not recommend changing scripts that support Node %s",
  async (node) => {
    const report = await scan({ scripts, engines: { node } });
    expect(report.findings.filter((finding) => finding.ruleId === id)).toHaveLength(0);
  },
);

test.each(["22", ">=22", "^22.0.0 || >=24", ">=18 >=22", "~24.1.0"])(
  "retains advice for Node %s",
  async (node) => {
    const report = await scan({ scripts, engines: { node } });
    expect(report.findings.filter((finding) => finding.ruleId === id)).toHaveLength(1);
  },
);

test.each([".nvmrc", ".node-version"])("respects inherited Node version file %s", async (file) => {
  const report = await scan(
    { workspaces: ["packages/*"] },
    {
      [file]: "18\n",
      "packages/app/package.json": JSON.stringify({ scripts }),
    },
  );
  expect(report.findings.filter((finding) => finding.ruleId === id)).toHaveLength(0);
});

test("a modern version file does not override the declared Node support range", async () => {
  const report = await scan({ scripts, engines: { node: ">=18" } }, { ".nvmrc": "22\n" });
  expect(report.findings.filter((finding) => finding.ruleId === id)).toHaveLength(0);
});

test.each([
  ["20", ""],
  ["${{ matrix.node }}", "    strategy:\n      matrix:\n        node: [20, 22]\n"],
])("preserves scripts used by a Node %s CI lane", async (version, strategy) => {
  const report = await scan(
    { scripts },
    {
      ".github/workflows/ci.yml": `on: push
jobs:
  test:
    runs-on: ubuntu-latest
${strategy}    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: '${version}'
      - run: npm run a
`,
    },
  );
  expect(report.findings.filter((finding) => finding.ruleId === id)).toHaveLength(0);
});

test.each(["preb", "postb"])("does not bypass matching lifecycle hook %s", async (hook) => {
  const report = await scan({ scripts: { ...scripts, [hook]: "echo hook" } });
  expect(report.findings.filter((finding) => finding.ruleId === id)).toHaveLength(0);
});

test("unsafe target does not suppress a separate safe delegation in the same script", async () => {
  const report = await scan({
    scripts: { a: "npm run b && npm run c", b: "echo b", preb: "echo hook", c: "echo c" },
  });
  const findings = report.findings.filter((finding) => finding.ruleId === id);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.aiHandoff).toContain("node --run c");
  expect(findings[0]?.aiHandoff).not.toContain("node --run b");
});

test("script location is scoped to the root scripts object", async () => {
  const report = await scan(`{
  "jest": { "a": "not a script" },
  "scripts": {
    "a": "npm run b",
    "b": "echo b"
  }
}`);
  const finding = report.findings.find((candidate) => candidate.ruleId === id);
  expect(finding?.location).toMatchObject({ path: "package.json", line: 4, column: 5 });
});

test("script location resolves escaped JSON keys", async () => {
  const report = await scan(
    '{\n  "scripts": {\n    "\\u0061": "npm run b",\n    "b": "echo b"\n  }\n}',
  );
  expect(report.findings.find((finding) => finding.ruleId === id)?.location.line).toBe(3);
});

test("unsupported workspace patterns remain visible in the final report", async () => {
  const report = await scan(
    { workspaces: ["packages/*", "other/?"] },
    { "packages/app/package.json": JSON.stringify({ scripts }) },
  );
  expect(
    report.analysisWarnings.some((warning) => warning.message.includes("unsupported workspace")),
  ).toBe(true);
  expect(
    report.findings.some(
      (finding) => finding.ruleId === id && finding.location.path === "packages/app/package.json",
    ),
  ).toBe(true);
});
