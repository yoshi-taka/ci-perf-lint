import { symlink } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { collectPdmSignals } from "../src/repository-signals/tooling/python.ts";
import { RepositoryScanContext } from "../src/repository-scan-context.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());
const hatchId = "hatch-without-uv-installer";
const pdmId = "pdm-without-use-uv";
const workspace = '[tool.uv.workspace]\nmembers=["packages/*"]\n';
const project = (name: string) => `[project]\nname="${name}"\nrequires-python=">=3.12"\n`;
const hatch = (adopted: boolean) =>
  `[tool.hatch.envs.default]\n${adopted ? 'installer="uv"\n' : 'dependencies=["pytest"]\n'}`;
async function setup(files: Record<string, string>) {
  const root = await dirs.create("apl-python-installer-workspaces-");
  await writeRepositoryFiles(root, files);
  return root;
}
async function report(root: string) {
  return analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
}
async function findings(root: string) {
  return (await report(root)).findings.filter(
    (f) => f.scope === "repository" && [hatchId, pdmId].includes(f.ruleId),
  );
}

test("root/modern sibling uv settings do not hide child Hatch/PDM advice, without workflows", async () => {
  const root = await setup({
    "pyproject.toml": project("root") + workspace + hatch(true),
    "pdm.toml": "use_uv=true\n",
    "packages/old/pyproject.toml": project("old") + hatch(false),
    "packages/old/pdm.toml": "",
    "packages/new/pyproject.toml": project("new") + hatch(true),
    "packages/new/pdm.toml": "use_uv=true\n",
    "packages/neutral/pyproject.toml": project("neutral"),
  });
  const found = await findings(root);
  expect(found.map((f) => `${f.ruleId}:${f.location.path}`).sort()).toEqual(
    [`${hatchId}:packages/old/pyproject.toml`, `${pdmId}:packages/old/pdm.toml`].sort(),
  );
  expect(found.every((f) => f.severity === "warning")).toBe(true);
  expect(found.every((f) => f.aiHandoff.includes('project "packages/old"'))).toBe(true);
});

test("child adoption never exempts root or another child", async () => {
  const root = await setup({
    "pyproject.toml": project("root") + workspace + hatch(false),
    "pdm.lock": "# local PDM lock evidence\n",
    "packages/a/pyproject.toml": project("a") + hatch(true),
    "packages/a/pdm.toml": "use_uv=true\n",
    "packages/b/pyproject.toml": project("b") + hatch(false),
    "packages/b/pdm.lock": "# local PDM lock evidence\n",
  });
  const found = await findings(root);
  expect(
    found
      .filter((f) => f.ruleId === hatchId)
      .map((f) => f.location.path)
      .sort(),
  ).toEqual(["packages/b/pyproject.toml", "pyproject.toml"]);
  expect(
    found
      .filter((f) => f.ruleId === pdmId)
      .map((f) => f.location.path)
      .sort(),
  ).toEqual(["packages/b/pdm.lock", "pdm.lock"]);
});

test("root CI commands enabling PDM uv do not suppress child local config advice", async () => {
  const root = await setup({
    "pyproject.toml": project("root") + workspace,
    ".github/workflows/ci.yml": `name: ci
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: pdm config --local use_uv true
      - run: pdm install
`,
    "packages/app/pyproject.toml": project("app"),
    "packages/app/pdm.toml": "use_uv=false\n",
  });
  expect((await findings(root)).map((f) => [f.ruleId, f.location.path])).toEqual([
    [pdmId, "packages/app/pdm.toml"],
  ]);
});

test("build backends alone do not establish child package-manager use", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/pdm/pyproject.toml": `${project(
      "pdm",
    )}[build-system]\nrequires=["pdm-backend"]\nbuild-backend="pdm.backend"\n[tool.pdm]\nuse_uv=false\n`,
    "packages/hatch/pyproject.toml": `${project(
      "hatch",
    )}[build-system]\nrequires=["hatchling"]\nbuild-backend="hatchling.build"\n[tool.hatch.build.targets.wheel]\npackages=["app"]\n[tool.hatch.version]\npath="app/version.py"\n`,
  });
  expect(await findings(root)).toEqual([]);
});

test("root Hatchling build/version metadata is not environment-management evidence either", async () => {
  const root = await setup({
    "pyproject.toml": `${
      project("root") + workspace
    }[tool.hatch.version]\npath="app/version.py"\n[tool.hatch.build.targets.wheel]\npackages=["app"]\n`,
    "packages/app/pyproject.toml": project("app") + hatch(false),
  });
  expect((await findings(root)).map((f) => f.location.path)).toEqual([
    "packages/app/pyproject.toml",
  ]);
});

test("Hatch standalone canonical envs config is detected and scoped to its owner", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/a/pyproject.toml": project("a"),
    "packages/a/hatch.toml": '[envs.default]\ninstaller="uv"\n',
    "packages/b/pyproject.toml": project("b"),
    "packages/b/hatch.toml": '[envs.default]\ndependencies=["pytest"]\n',
  });
  const found = await findings(root);
  expect(found).toHaveLength(1);
  expect(found[0]?.location).toEqual({ path: "packages/b/hatch.toml", line: 1, column: 1 });
});

test("PDM adoption must be in the owner's pdm.toml root, not pyproject or a nested config table", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/a/pyproject.toml": `${project("a")}[tool.pdm]\nuse_uv=true\n`,
    "packages/a/pdm.lock": "",
    "packages/b/pyproject.toml": project("b"),
    "packages/b/pdm.toml": "[other]\nuse_uv=true\n",
    "packages/c/pyproject.toml": project("c"),
    "packages/c/pdm.toml": "# local config\nuse_uv=true # adopted\n",
  });
  expect((await findings(root)).map((f) => f.location.path).sort()).toEqual([
    "packages/a/pyproject.toml",
    "packages/b/pdm.toml",
  ]);
});

test("excluded, undeclared and unmanaged children cannot contribute usage/adoption", async () => {
  const root = await setup({
    "pyproject.toml":
      '[tool.uv.workspace]\nmembers=["packages/*"]\nexclude=["packages/excluded"]\n',
    "packages/excluded/pyproject.toml": project("excluded") + hatch(false),
    "packages/excluded/pdm.lock": "",
    "packages/unmanaged/pyproject.toml": `${project("unmanaged") + hatch(false)}[tool.uv]\nmanaged=false\n`,
    "packages/unmanaged/pdm.lock": "",
    "unrelated/pyproject.toml": project("unrelated") + hatch(false),
    "unrelated/pdm.lock": "",
  });
  expect(await findings(root)).toEqual([]);
});

test("external member configs and lockfiles cannot supply usage or adoption", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/app/pyproject.toml": project("app") + hatch(false),
    "packages/app/pdm.lock": "",
    "packages/neutral/pyproject.toml": project("neutral"),
  });
  const outside = await setup({
    "hatch.toml": '[envs.default]\ninstaller="uv"\n',
    "pdm.toml": "use_uv=true\n",
    "pdm.lock": "# external\n",
  });
  for (const file of ["hatch.toml", "pdm.toml"]) {
    await symlink(path.join(outside, file), path.join(root, "packages", "app", file));
  }
  await symlink(path.join(outside, "pdm.lock"), path.join(root, "packages", "neutral", "pdm.lock"));
  const result = await report(root);
  const found = result.findings.filter(
    (f) => f.scope === "repository" && [hatchId, pdmId].includes(f.ruleId),
  );
  expect(found).toEqual([]);
  expect(result.analysisWarnings.some((w) => w.message.includes("outside the repository"))).toBe(
    true,
  );
});

test("advice is project-local, compatibility-aware, and groups equivalent projects", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    ...Object.fromEntries(
      ["a", "b"].flatMap((name) => [
        [`packages/${name}/pyproject.toml`, project(name) + hatch(false)],
        [`packages/${name}/pdm.lock`, ""],
      ]),
    ),
  });
  const found = await findings(root);
  const hatchFindings = found.filter((f) => f.ruleId === hatchId);
  const pdmFindings = found.filter((f) => f.ruleId === pdmId);
  expect(hatchFindings).toHaveLength(2);
  expect(pdmFindings).toHaveLength(2);
  expect(new Set(hatchFindings.map((f) => f.suggestion)).size).toBe(1);
  expect(new Set(pdmFindings.map((f) => f.suggestion)).size).toBe(1);
  expect(hatchFindings[0]?.suggestion).toContain("[tool.hatch.envs.default]");
  expect(hatchFindings[0]?.aiHandoff).toContain("preserve intentional pip environments");
  expect(pdmFindings[0]?.aiHandoff).toContain("PEP 582");
  expect(pdmFindings[0]?.aiHandoff).toContain("not pyproject.toml or global/root/sibling config");
});

test("scoped PDM signal API does not treat build config or unrelated root workflow evidence as adoption", async () => {
  const root = await setup({
    "pyproject.toml": workspace,
    "packages/app/pyproject.toml": `${project("app")}[tool.pdm]\nuse_uv=true\n`,
  });
  const context = new RepositoryScanContext(root, []);
  expect(await collectPdmSignals(context, [], "packages/app")).toEqual({
    usesPdm: false,
    usesUv: false,
  });
});
