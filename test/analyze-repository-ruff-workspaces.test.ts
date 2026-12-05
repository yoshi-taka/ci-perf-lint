import { symlink } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());
const blackId = "prefer-ruff-format-over-black";
const isortId = "prefer-ruff-import-sorting-over-isort";
const workspace = '[tool.uv.workspace]\nmembers=["packages/*"]\n';
const project = (name: string) => `[project]\nname="${name}"\nrequires-python=">=3.12"\n`;
const black = "[tool.black]\nline-length=88\n";
const isort = '[tool.isort]\nprofile="black"\n';
const ruff = "[tool.ruff]\nline-length=88\n";

async function setup(files: Record<string, string>) {
  const root = await dirs.create("apl-ruff-workspaces-");
  await writeRepositoryFiles(root, files);
  return root;
}
async function report(root: string) {
  return analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
}
async function findings(root: string) {
  return (await report(root)).findings.filter(
    (f) => f.scope === "repository" && [blackId, isortId].includes(f.ruleId),
  );
}

test("root and sibling Ruff cannot suppress child Black/isort, with no workflows", async () => {
  const root = await setup({
    "pyproject.toml": project("root") + workspace + ruff,
    "packages/old/pyproject.toml": project("old") + black + isort,
    "packages/new/pyproject.toml": project("new") + black + isort + ruff,
    "packages/neutral/pyproject.toml": project("neutral"),
  });
  const found = await findings(root);
  expect(found.map((f) => `${f.ruleId}:${f.location.path}`).sort()).toEqual(
    [`${blackId}:packages/old/pyproject.toml`, `${isortId}:packages/old/pyproject.toml`].sort(),
  );
  expect(found.every((f) => f.severity === "warning")).toBe(true);
  expect(found.every((f) => f.aiHandoff.includes('project "packages/old"'))).toBe(true);
  expect(found.find((f) => f.ruleId === blackId)?.location.line).toBe(4);
  expect(found.find((f) => f.ruleId === isortId)?.location.line).toBe(6);
});

test("root tools are not inherited by neutral children, and child Ruff does not suppress root", async () => {
  const root = await setup({
    "pyproject.toml": project("root") + workspace + black + isort,
    "packages/neutral/pyproject.toml": project("neutral"),
    "packages/adopted/pyproject.toml": project("adopted") + black + isort + ruff,
  });
  const found = await findings(root);
  expect(found.map((f) => f.ruleId).sort()).toEqual([blackId, isortId].sort());
  expect(found.every((f) => f.location.path === "pyproject.toml")).toBe(true);
});

test("siblings do not borrow tool usage, even when one only has Ruff", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/black/pyproject.toml": project("black-project") + black,
    "packages/isort/pyproject.toml": `${project("sort-project")}[tool.isort]\nline_length=88\n`,
    "packages/ruff/pyproject.toml": project("ruff-project") + ruff,
  });
  expect((await findings(root)).map((f) => `${f.ruleId}:${f.location.path}`).sort()).toEqual(
    [`${blackId}:packages/black/pyproject.toml`, `${isortId}:packages/isort/pyproject.toml`].sort(),
  );
});

test("same-project Ruff still exempts both rules, including lint-only evidence", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/app/pyproject.toml": `${
      project("app") + black + isort
    }[tool.ruff.lint]\nselect=["F"]\n`,
  });
  expect(await findings(root)).toEqual([]);
});

test("an isort Black-compatible profile alone is not member Black usage", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/app/pyproject.toml": project("app") + isort,
  });
  expect((await findings(root)).map((f) => f.ruleId)).toEqual([isortId]);
});

test.each(["ruff.toml", ".ruff.toml"])(
  "standalone member Ruff config exempts only its owner: %s",
  async (filename) => {
    const root = await setup({
      "pyproject.toml": workspace,
      "packages/a/pyproject.toml": project("a") + black + isort,
      [`packages/a/${filename}`]: "line-length=88\n",
      "packages/b/pyproject.toml": project("b") + black + isort,
    });
    const found = await findings(root);
    expect(found).toHaveLength(2);
    expect(found.every((f) => f.location.path === "packages/b/pyproject.toml")).toBe(true);
  },
);

test("an external standalone Ruff config leaves a member unclassified, not advised through its link", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/app/pyproject.toml": project("app") + black + isort,
  });
  const outside = await setup({ "ruff.toml": "line-length=88\n" });
  await symlink(path.join(outside, "ruff.toml"), path.join(root, "packages/app/ruff.toml"));
  const result = await report(root);
  expect(result.findings.filter((f) => [blackId, isortId].includes(f.ruleId))).toEqual([]);
  expect(result.analysisWarnings.some((w) => w.message.includes("outside the repository"))).toBe(
    true,
  );
});

test.each([
  ["dev-requirements.txt", "black==25.1.0\nisort==6.0.1\n"],
  ["requirements-dev.txt", "black==25.1.0\nisort==6.0.1\n"],
  [
    ".pre-commit-config.yaml",
    "repos:\n  - repo: https://github.com/psf/black\n  - repo: https://github.com/pycqa/isort\n",
  ],
  [
    ".pre-commit-config.yml",
    "repos:\n  - repo: https://github.com/psf/black\n  - repo: https://github.com/pycqa/isort\n",
  ],
])("member evidence locations use the real local source: %s", async (filename, text) => {
  const root = await setup({
    "pyproject.toml": workspace + ruff,
    "packages/app/pyproject.toml": project("app"),
    [`packages/app/${filename}`]: text,
  });
  const found = await findings(root);
  expect(found).toHaveLength(2);
  expect(found.every((f) => f.location.path === `packages/app/${filename}`)).toBe(true);
});

test("package.json and lockfiles alone do not invent member Python tooling usage", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "package.json": '{"scripts":{"format":"black . && isort ."}}',
    "packages/app/pyproject.toml": project("app"),
    "packages/app/package.json": '{"scripts":{"format":"black . && isort ."}}',
    "packages/app/uv.lock": 'name="black"\nname="isort"\n',
  });
  expect(await findings(root)).toEqual([]);
});

test("exclusions, unmanaged and undeclared projects remain out of scope", async () => {
  const root = await setup({
    "pyproject.toml":
      '[tool.uv.workspace]\nmembers=["packages/*"]\nexclude=["packages/excluded"]\n',
    "packages/excluded/pyproject.toml": project("excluded") + black + isort,
    "packages/unmanaged/pyproject.toml": `${
      project("unmanaged") + black + isort
    }[tool.uv]\nmanaged=false\n`,
    "unrelated/pyproject.toml": project("unrelated") + black + isort,
  });
  expect(await findings(root)).toEqual([]);
});

test("unknown workspace exclusions retain root and report incomplete discovery", async () => {
  const root = await setup({
    "pyproject.toml": `[tool.uv.workspace]\nmembers=["packages/*"]\nexclude=["packages/[ab]"]\n${black}${isort}`,
    "packages/app/pyproject.toml": project("app") + black + isort,
  });
  const result = await report(root);
  const found = result.findings.filter((f) => [blackId, isortId].includes(f.ruleId));
  expect(found).toHaveLength(2);
  expect(found.every((f) => f.location.path === "pyproject.toml")).toBe(true);
  expect(
    result.analysisWarnings.some((w) => w.message.includes("unsupported workspace pattern")),
  ).toBe(true);
});

test("external member files cannot supply usage or exempt valid local evidence", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/app/pyproject.toml": project("app") + black + isort,
    "packages/neutral/pyproject.toml": project("neutral"),
  });
  const outside = await setup({
    "requirements.txt": "ruff\n",
    "requirements-dev.txt": "black\nisort\n",
  });
  await symlink(
    path.join(outside, "requirements.txt"),
    path.join(root, "packages/app/requirements.txt"),
  );
  await symlink(
    path.join(outside, "requirements-dev.txt"),
    path.join(root, "packages/neutral/requirements-dev.txt"),
  );
  const result = await report(root);
  const found = result.findings.filter((f) => [blackId, isortId].includes(f.ruleId));
  expect(found).toHaveLength(2);
  expect(found.every((f) => f.location.path === "packages/app/pyproject.toml")).toBe(true);
  expect(result.analysisWarnings.some((w) => w.message.includes("outside the repository"))).toBe(
    true,
  );
});

test("workflow commands are not borrowed as member usage or adoption", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    ".github/workflows/ci.yml": `name: ci
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: ruff format .
      - run: ruff check --select I .
      - run: black . && isort .
`,
    "packages/app/pyproject.toml": project("app") + black + isort,
    "packages/neutral/pyproject.toml": project("neutral"),
  });
  const found = await findings(root);
  expect(found).toHaveLength(2);
  expect(found.every((f) => f.location.path === "packages/app/pyproject.toml")).toBe(true);
});

test("guidance preserves style/import policy and uses generic aggregation keys", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/a/pyproject.toml": project("a") + black + isort,
    "packages/b/pyproject.toml": project("b") + black + isort,
  });
  const found = await findings(root);
  expect(found).toHaveLength(4);
  for (const id of [blackId, isortId]) {
    const matched = found.filter((f) => f.ruleId === id);
    expect(new Set(matched.map((f) => f.suggestion)).size).toBe(1);
    expect(new Set(matched.map((f) => f.measurementHint)).size).toBe(1);
    expect(
      matched.every((f) => f.aiHandoff.includes("Do not remove root/sibling dependencies")),
    ).toBe(true);
  }
  expect(found.find((f) => f.ruleId === blackId)?.aiHandoff).toContain("known output differences");
  expect(found.find((f) => f.ruleId === isortId)?.aiHandoff).toContain(
    "Ruff formatting does not sort imports",
  );
  expect(found.find((f) => f.ruleId === isortId)?.aiHandoff).toContain(
    "preserve import-order side effects",
  );
});
