import { symlink } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());
const ruleId = "pdm-without-use-uv";
const project = '[project]\nname="app"\nrequires-python=">=3.12"\n';
const install = { run: "pdm install" };
const job = (steps: Record<string, unknown>[], extra = {}) => ({
  "runs-on": "ubuntu-latest",
  steps: [{ uses: "actions/checkout@v4" }, ...steps],
  ...extra,
});
async function scan(
  jobs: Record<string, unknown>,
  files: Record<string, string>,
  extra: Record<string, unknown> = {},
) {
  const root = await dirs.create("apl-pdm-workflow-context-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify({ name: "ci", on: "push", jobs, ...extra }),
    ...files,
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return { root, report, hits: report.findings.filter((f) => f.ruleId === ruleId) };
}
const workflowHits = (hits: Awaited<ReturnType<typeof scan>>["hits"]) =>
  hits.filter((f) => f.scope !== "repository");

test("fundmate regression: enabled child config is honored and no phantom root advice is created", async () => {
  const { hits } = await scan(
    {
      update: job([
        { run: "pdm config python.use_venv true", "working-directory": "backend" },
        { run: "pdm update", "working-directory": "backend" },
      ]),
    },
    { "backend/pyproject.toml": project, "backend/pdm.toml": "use_uv=true\n" },
  );
  expect(hits).toEqual([]);
});

test("explicit step env overrides enabled local file without claiming the setting is absent", async () => {
  const { hits } = await scan(
    {
      backend: job([{ ...install, env: { PDM_USE_UV: "false" }, "working-directory": "backend" }]),
    },
    { "backend/pyproject.toml": project, "backend/pdm.toml": "use_uv=true\n" },
  );
  const found = workflowHits(hits);
  expect(found).toHaveLength(1);
  expect(found[0]?.message).toContain("PDM_USE_UV");
  expect(found[0]?.message).not.toContain('without "use_uv = true" configured');
  expect(found[0]?.aiHandoff).toContain("Preserve intentional");
});

test("root enabled config is not inherited across a child project boundary", async () => {
  const { hits } = await scan(
    {
      backend: job([{ ...install, "working-directory": "backend" }]),
    },
    { "pyproject.toml": project, "pdm.toml": "use_uv=true\n", "backend/pyproject.toml": project },
  );
  expect(workflowHits(hits)).toHaveLength(1);
  expect(workflowHits(hits)[0]?.message).toContain("backend");
});

test("step > job > workflow cwd and environment precedence are respected", async () => {
  const { hits } = await scan(
    {
      check: job(
        [{ ...install, "working-directory": "enabled", env: { PDM_USE_UV: "true" } }, install],
        {
          defaults: { run: { "working-directory": "disabled" } },
          env: { PDM_USE_UV: "false" },
        },
      ),
    },
    {
      "enabled/pyproject.toml": project,
      "enabled/pdm.toml": "use_uv=true\n",
      "disabled/pyproject.toml": project,
      "disabled/pdm.toml": "use_uv=true\n",
    },
    { defaults: { run: { "working-directory": "wrong" } }, env: { PDM_USE_UV: "true" } },
  );
  expect(workflowHits(hits)).toHaveLength(1);
  expect(workflowHits(hits)[0]?.message).toContain("disabled");
});

test("local enable commands do not exempt other projects or other jobs", async () => {
  const { hits } = await scan(
    {
      configured: job([
        { run: "pdm config --local use_uv true", "working-directory": "a" },
        { ...install, "working-directory": "a" },
        { ...install, "working-directory": "b" },
      ]),
      independent: job([{ ...install, "working-directory": "a" }]),
    },
    { "a/pyproject.toml": project, "b/pyproject.toml": project },
  );
  expect(workflowHits(hits)).toHaveLength(2);
  expect(
    workflowHits(hits).some(
      (f) => f.message.includes('Job "configured"') && f.message.includes("b"),
    ),
  ).toBe(true);
  expect(workflowHits(hits).some((f) => f.message.includes('Job "independent"'))).toBe(true);
});

test("global enable in the same job cannot override an explicit local false", async () => {
  const { hits } = await scan(
    {
      check: job([
        { run: "pdm config use_uv true" },
        { ...install, "working-directory": "backend" },
      ]),
    },
    {
      "pyproject.toml": project,
      "backend/pyproject.toml": project,
      "backend/pdm.toml": "use_uv=false\n",
    },
  );
  expect(workflowHits(hits)).toHaveLength(1);
});

test("an earlier install is not exempted by a later enable command", async () => {
  const { hits } = await scan(
    {
      check: job([install, { run: "pdm config --local use_uv true" }]),
    },
    { "pyproject.toml": project },
  );
  expect(workflowHits(hits)).toHaveLength(1);
});

test("conditional config writes are unknown, not assumed to execute", async () => {
  const { hits } = await scan(
    {
      check: job([
        { run: "pdm config --local use_uv true", if: "${{ inputs.enable_uv }}" },
        install,
      ]),
      independent: job([install]),
    },
    { "pyproject.toml": project },
  );
  expect(workflowHits(hits)).toHaveLength(1);
  expect(workflowHits(hits)[0]?.message).toContain('Job "independent"');
});

test("a subdirectory without its own manifest uses the nearest owning project", async () => {
  const { hits } = await scan(
    {
      check: job([{ ...install, "working-directory": "backend/tests" }]),
    },
    {
      "backend/pyproject.toml": project,
      "backend/pdm.toml": "use_uv=true\n",
      "backend/tests/.keep": "",
    },
  );
  expect(workflowHits(hits)).toEqual([]);
});

test.each([
  { run: "PDM_USE_UV=true pdm install" },
  { run: "env PDM_USE_UV=yes python -m pdm install" },
  { run: "export PDM_USE_UV=true\npdm install" },
])("literal inline/export overrides are scoped to the actual command: %j", async (step) => {
  const { hits } = await scan({ check: job([step]) }, { "pyproject.toml": project });
  expect(workflowHits(hits)).toEqual([]);
});

test("an assignment on echo does not exempt a following install", async () => {
  const { hits } = await scan(
    {
      check: job([{ run: "PDM_USE_UV=true echo configured\npdm install" }]),
    },
    { "pyproject.toml": project },
  );
  expect(workflowHits(hits)).toHaveLength(1);
});

test.each([
  { run: "pdm install", "working-directory": "${{ matrix.path }}" },
  { run: "cd backend && pdm install" },
  { run: "pdm -p backend install" },
  { run: "pdm install", env: { PDM_USE_UV: "${{ inputs.use_uv }}" } },
  { run: "pdm install", env: "${{ fromJSON(inputs.environment) }}" },
  { run: "pdm install", shell: "pwsh" },
])("unknown context is not replaced with root configuration: %j", async (step) => {
  const { hits } = await scan({ check: job([step]) }, { "pyproject.toml": project });
  expect(workflowHits(hits)).toEqual([]);
});

test("checkout path is mapped to the analyzed repository; foreign checkout stays unknown", async () => {
  const files = { "backend/pyproject.toml": project, "backend/pdm.toml": "use_uv=true\n" };
  const { hits } = await scan(
    {
      own: job(
        [
          { uses: "actions/checkout@v4", with: { path: "source" } },
          { ...install, "working-directory": "source/backend" },
        ],
        {
          steps: [
            { uses: "actions/checkout@v4", with: { path: "source" } },
            { ...install, "working-directory": "source/backend" },
          ],
        },
      ),
      foreign: job([], {
        steps: [{ uses: "actions/checkout@v4", with: { repository: "other/repo" } }, install],
      }),
    },
    files,
  );
  expect(workflowHits(hits)).toEqual([]);
});

test("malformed config and multiline examples do not supply false enablement", async () => {
  const { hits } = await scan(
    {
      malformed: job([{ ...install, "working-directory": "bad" }]),
      example: job([{ ...install, "working-directory": "example" }]),
    },
    {
      "bad/pyproject.toml": project,
      "bad/pdm.toml": "use_uv = [\n",
      "example/pyproject.toml": project,
      "example/pdm.toml": 'description = """\nuse_uv=true\n"""\n',
    },
  );
  expect(workflowHits(hits)).toHaveLength(1);
  expect(workflowHits(hits)[0]?.message).toContain('Job "example"');
});

test("external config links are unknown rather than imported or edited", async () => {
  const { root } = await scan(
    { check: job([{ ...install, "working-directory": "backend" }]) },
    { "backend/pyproject.toml": project },
  );
  const outside = await dirs.create("apl-pdm-context-external-");
  await writeRepositoryFiles(outside, { "pdm.toml": "use_uv=false\n" });
  await symlink(path.join(outside, "pdm.toml"), path.join(root, "backend/pdm.toml"));
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  expect(workflowHits(report.findings.filter((f) => f.ruleId === ruleId))).toEqual([]);
});
