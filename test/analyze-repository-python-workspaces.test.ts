import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { RepositoryScanContext } from "../src/repository-scan-context.ts";
import { collectPythonSignals } from "../src/repository-signals/tooling/python.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
const ruleId = "prefer-python-3-11";
afterEach(async () => dirs.cleanup());

const workspace = '[tool.uv.workspace]\nmembers = ["packages/*"]\n';
const project = (name: string, requirement = ">=3.8") =>
  `[project]\nname = "${name}"\nrequires-python = "${requirement}"\n`;

async function setup(files: Record<string, string>) {
  const root = await dirs.create("apl-python-workspaces-");
  await writeRepositoryFiles(root, files);
  return root;
}
async function findings(root: string) {
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test("child-only pins are found without a heavy workflow; root/sibling pins are not inherited", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    ".python-version": "3.12\n",
    "packages/old/pyproject.toml": project("old"),
    "packages/old/.python-version": "# tooling pin\n3.10.13\n",
    "packages/new/pyproject.toml": project("new"),
    "packages/new/.python-version": "3.12\n",
    "packages/unknown/pyproject.toml": project("unknown"),
    "unrelated/pyproject.toml": project("unrelated", "==3.9.*"),
  });
  const found = await findings(root);
  expect(found).toHaveLength(1);
  expect(found[0]?.location).toEqual({ path: "packages/old/.python-version", line: 2, column: 1 });
  expect(found[0]?.aiHandoff).toContain('project "packages/old"');
  expect(found[0]?.aiHandoff).toContain("do not raise a support floor");
});

test("root pins stay local and modern children do not suppress old siblings", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    ".python-version": "3.9\n",
    "packages/a/pyproject.toml": project("a", ">=3.9,<3.11"),
    "packages/b/pyproject.toml": project("b", ">=3.11"),
  });
  const found = await findings(root);
  expect(found.map((f) => f.location.path).sort()).toEqual([
    ".python-version",
    "packages/a/pyproject.toml",
  ]);
  expect(found.find((f) => f.location.path.endsWith("pyproject.toml"))?.location.line).toBe(3);
  expect(found.every((f) => f.severity === "warning")).toBe(true);
});

test("exclusions, invalid/unmanaged members, virtualenvs and broad fixture noise are skipped", async () => {
  const root = await setup({
    "pyproject.toml": '[tool.uv.workspace]\nmembers=["**"]\nexclude=["packages/excluded"]\n',
    "packages/app/pyproject.toml": project("app", "==3.10.*"),
    "packages/excluded/pyproject.toml": project("excluded", "==3.10.*"),
    "packages/broken/pyproject.toml": "[project",
    "packages/nameless/pyproject.toml": 'requires-python="==3.10"',
    "packages/unmanaged/pyproject.toml": `${project("unmanaged", "==3.10.*")}[tool.uv]\nmanaged=false\n`,
    "packages/.venv/pyproject.toml": project("venv", "==3.10.*"),
    "packages/venv/pyproject.toml": project("venv", "==3.10.*"),
    "test/fixtures/example/pyproject.toml": project("fixture", "==3.10.*"),
    "dist/app/pyproject.toml": project("built", "==3.10.*"),
  });
  expect((await findings(root)).map((f) => f.location.path)).toEqual([
    "packages/app/pyproject.toml",
  ]);
});

test("root metadata strings/comments do not declare workspaces or an old Python version", async () => {
  const root = await setup({
    "pyproject.toml": `[project]
name = "root"
description = '''
[tool.uv.workspace]
members=["packages/*"]
requires-python="==3.10"
'''
# requires-python="==3.10"
requires-python=">=3.12"
`,
    "packages/app/pyproject.toml": project("app", "==3.10.*"),
  });
  expect(await findings(root)).toHaveLength(0);
});

test.each([
  { declaration: 'members=["packages/*", "other/?"]', expected: true },
  { declaration: 'members=["packages/*"]\nexclude=["packages/[x]"]', expected: false },
  { declaration: "members=[1]", expected: false },
])(
  "unsupported positives/exclusions have conservative behavior: %j",
  async ({ declaration, expected }) => {
    const root = await setup({
      "pyproject.toml": `[tool.uv.workspace]\n${declaration}\n`,
      "packages/app/pyproject.toml": project("app", "==3.10.*"),
    });
    const report = await analyzeRepository({
      cwd: root,
      targetPath: ".",
      mode: "strict",
      topCount: 1000,
    });
    expect(report.findings.filter((f) => f.ruleId === ruleId)).toHaveLength(expected ? 1 : 0);
    expect(report.analysisWarnings.some((warning) => warning.source === "pyproject.toml")).toBe(
      true,
    );
  },
);

test.each(["pypy3.10-7.3.13", "3.10\n3.12", "toolchain-3.10-custom"])(
  "unknown/multiple runtime requests are not treated as a CPython pin: %s",
  async (request) => {
    const root = await setup({ ".python-version": request });
    expect(await findings(root)).toHaveLength(0);
  },
);

test("scoped tool signals do not merge Black/Ruff or version evidence", async () => {
  const root = await setup({
    "pyproject.toml": `${project("root", ">=3.11")}[tool.ruff]\nline-length=88\n`,
    "packages/app/pyproject.toml": `${project("app", "==3.10.*")}[tool.black]\nline-length=88\n`,
  });
  const context = new RepositoryScanContext(root, []);
  const rootSignals = await collectPythonSignals(context);
  const childSignals = await collectPythonSignals(context, "packages/app");
  expect(rootSignals.usesRuff).toBe(true);
  expect(rootSignals.usesBlack).toBe(false);
  expect(rootSignals.versionOccurrences).toEqual([]);
  expect(childSignals.usesBlack).toBe(true);
  expect(childSignals.usesRuff).toBe(false);
  expect(childSignals.versionOccurrences[0]?.path).toBe("packages/app/pyproject.toml");
});

test("discovery is cached per scan and resets with clearCaches", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/a/pyproject.toml": project("a"),
  });
  const context = new RepositoryScanContext(root, []);
  const first = context.pythonProjectDirectories();
  expect(context.pythonProjectDirectories()).toBe(first);
  expect(await first).toEqual([".", "packages/a"]);
  await writeRepositoryFiles(root, { "packages/b/pyproject.toml": project("b") });
  expect(await context.pythonProjectDirectories()).toBe(await first);
  context.clearCaches();
  expect(await context.pythonProjectDirectories()).toEqual([".", "packages/a", "packages/b"]);
});

test("external member/config symlinks cannot import an old version", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/app/pyproject.toml": project("app"),
  });
  const outside = await dirs.create("apl-python-outside-");
  await writeFile(path.join(outside, "pyproject.toml"), project("outside", "==3.10.*"));
  await writeFile(path.join(outside, ".python-version"), "3.10\n");
  await mkdir(path.join(root, "packages"), { recursive: true });
  await symlink(outside, path.join(root, "packages", "external"));
  await symlink(
    path.join(outside, ".python-version"),
    path.join(root, "packages", "app", ".python-version"),
  );
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  expect(report.findings.filter((f) => f.ruleId === ruleId)).toHaveLength(0);
  expect(
    report.analysisWarnings.some((warning) => warning.message.includes("outside the repository")),
  ).toBe(true);
});
