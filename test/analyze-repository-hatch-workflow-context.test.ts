import { symlink } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(() => dirs.cleanup());
const project = '[project]\nname="app"\nrequires-python=">=3.12"\n';
const defaultPip = `${project}\n[tool.hatch.envs.default]\n`;
const defaultUv = `${defaultPip}installer="uv"\n`;
const run = { run: "hatch run lint" };
const uvKey = "HATCH_ENV_TYPE_VIRTUAL_UV_PATH";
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
  const root = await dirs.create("apl-hatch-workflow-context-");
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
  const hits = report.findings.filter(
    (f) => f.ruleId === "hatch-without-uv-installer" && f.scope !== "repository",
  );
  return { root, hits };
}

test("skyflo regression: child Hatch work is detected without root Hatch configuration", async () => {
  const { hits } = await scan(
    {
      engine: job([
        { run: 'python -m pip install "hatch>=1.13,<2.0"' },
        { ...run, "working-directory": "engine" },
      ]),
      mcp: job([{ run: "uv sync", "working-directory": "mcp" }]),
    },
    { "engine/pyproject.toml": defaultPip, "mcp/pyproject.toml": project },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "engine"');
  expect(hits[0]?.suggestion).toContain("[tool.hatch.envs.default]");
  expect(hits[0]?.suggestion).toContain("[envs.default]");
  expect(hits[0]?.aiHandoff).toContain("Preserve intentional");
});

test("datalad-next regression: runtime uv-path write is not mistaken for disabled uv", async () => {
  const { hits } = await scan(
    {
      test: job([
        {
          run: `if [ "$RUNNER_OS" = Windows ]; then\n uv="uv.exe"\nelse\n uv="uv"\nfi\necho "${uvKey}=$uv" >> "$GITHUB_ENV"`,
        },
        { run: "hatch test --cover" },
      ]),
      mypy: job([{ run: "hatch run types:mypy ${{ inputs.files }}" }]),
    },
    { "pyproject.toml": `${defaultPip}\n[tool.hatch.envs.hatch-test]\n[tool.hatch.envs.types]\n` },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('Job "mypy"');
});

test("Hatch coverage regression: detached environment does not inherit default uv", async () => {
  const { hits } = await scan(
    { coverage: job([{ run: "hatch run coverage:combine" }]), test: job([run]) },
    {
      "pyproject.toml": project,
      "hatch.toml": '[envs.default]\ninstaller="uv"\n[envs.coverage]\ndetached=true\n',
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('environment "coverage"');
});

test("root and siblings cannot exempt the owning child project", async () => {
  const { hits } = await scan(
    {
      child: job([{ ...run, "working-directory": "child" }]),
      sibling: job([{ ...run, "working-directory": "sibling" }]),
      root: job([run]),
    },
    {
      "pyproject.toml": defaultUv,
      "child/pyproject.toml": defaultPip,
      "sibling/pyproject.toml": defaultUv,
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "child"');
});

test("step > job > workflow cwd and env precedence; empty env path falls back to config", async () => {
  const { hits } = await scan(
    {
      check: job(
        [
          { ...run, "working-directory": "enabled" },
          { ...run, env: { [uvKey]: "" } },
        ],
        { defaults: { run: { "working-directory": "disabled" } }, env: { [uvKey]: "uv" } },
      ),
    },
    { "enabled/pyproject.toml": defaultUv, "disabled/pyproject.toml": defaultPip },
    { defaults: { run: { "working-directory": "wrong" } }, env: { [uvKey]: "" } },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "disabled"');
});

test.each([
  { ...run, env: { [uvKey]: "uv" } },
  { ...run, env: { [uvKey]: "${{ inputs.uv }}" } },
  { run: `${uvKey}=uv hatch run lint` },
  { run: `env ${uvKey}=uv python -m hatch run lint` },
  { run: `export ${uvKey}=uv\nhatch run lint` },
])("effective command env prevents redundant installer advice: %j", async (step) => {
  const { hits } = await scan({ check: job([step]) }, { "pyproject.toml": defaultPip });
  expect(hits).toEqual([]);
});

test("temporary env on echo does not enable Hatch; exports do not cross steps", async () => {
  const { hits } = await scan(
    {
      echo: job([{ run: `${uvKey}=uv echo enabled\nhatch run lint` }]),
      exported: job([{ run: `export ${uvKey}=uv` }, run]),
    },
    { "pyproject.toml": defaultPip },
  );
  expect(hits).toHaveLength(2);
});

test("GITHUB_ENV uncertainty is ordered, job-isolated and overridden by step env", async () => {
  const { hits } = await scan(
    {
      before: job([run, { run: `echo "${uvKey}=uv" >> "$GITHUB_ENV"` }]),
      uncertain: job([{ run: `echo "${uvKey}=$UV" >> "$GITHUB_ENV"` }, run]),
      explicit: job([
        { run: `echo "${uvKey}=$UV" >> "$GITHUB_ENV"` },
        { ...run, env: { [uvKey]: "" } },
      ]),
      independent: job([run]),
    },
    { "pyproject.toml": defaultPip },
  );
  expect(hits).toHaveLength(3);
  expect(hits.some((f) => f.message.includes('Job "uncertain"'))).toBe(false);
});

test.each([
  { run: "hatch -e slow run lint" },
  { run: "hatch --env=slow run lint" },
  { run: "hatch run slow:lint", env: { HATCH_ENV: "fast" } },
  { ...run, env: { HATCH_ENV: "slow" } },
  { run: "hatch env create slow" },
])("literal environment selection is local: %j", async (step) => {
  const { hits } = await scan(
    { check: job([step]) },
    {
      "pyproject.toml": `${defaultUv}\n[tool.hatch.envs.fast]\n[tool.hatch.envs.slow]\ninstaller="pip"\n`,
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('environment "slow"');
});

test("template inheritance, self-template and config uv-path match effective installer", async () => {
  const { hits } = await scan(
    {
      inherited: job([{ run: "hatch run child:lint" }]),
      custom: job([{ run: "hatch run custom:lint" }]),
      self: job([{ run: "hatch run self:lint" }]),
      path: job([{ run: "hatch run path:lint" }]),
    },
    {
      "pyproject.toml": `${defaultUv}
[tool.hatch.envs.child]
[tool.hatch.envs.base]
installer="pip"
[tool.hatch.envs.custom]
template="base"
[tool.hatch.envs.self]
template="self"
[tool.hatch.envs.path]
installer="pip"
uv-path="uv"
`,
    },
  );
  expect(hits).toHaveLength(2);
  expect(hits.some((f) => f.message.includes('Job "custom"'))).toBe(true);
  expect(hits.some((f) => f.message.includes('Job "self"'))).toBe(true);
});

test("standalone hatch.toml replaces pyproject Hatch settings; nearest owner wins", async () => {
  const { hits } = await scan(
    { check: job([{ ...run, "working-directory": "child/tests" }]) },
    {
      "pyproject.toml": defaultUv,
      "child/pyproject.toml": defaultUv,
      "child/hatch.toml": "[envs.default]\n",
      "child/tests/.keep": "",
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "child"');
});

test("build-only standalone config preserves pyproject envs rather than resetting them", async () => {
  const { hits } = await scan(
    { check: job([run]) },
    {
      "pyproject.toml": defaultUv,
      "hatch.toml": '[build.targets.wheel]\npackages=["src"]\n',
    },
  );
  expect(hits).toEqual([]);
});

test("legacy singular configuration does not configure the workflow's actual default environment", async () => {
  const { hits } = await scan(
    { check: job([run]) },
    { "pyproject.toml": `${project}\n[tool.hatch.env]\ninstaller="uv"\n` },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.suggestion).toContain("[tool.hatch.envs.default]");
});

test.each([
  { ...run, "working-directory": "${{ matrix.path }}" },
  { ...run, "working-directory": "../outside" },
  { run: "cd child && hatch run lint" },
  { run: "source env.sh\nhatch run lint" },
  { run: "hatch -p child run lint" },
  { run: "hatch --config global.toml run lint" },
  { ...run, env: { HATCH_PROJECT: "child" } },
  { ...run, env: { HATCH_CONFIG: "global.toml" } },
  { ...run, env: { HATCH_ENV: "${{ matrix.env }}" } },
  { ...run, env: "${{ fromJSON(inputs.environment) }}" },
  { ...run, env: ["not-a-map"] },
  { ...run, "working-directory": ["not-a-path"] },
  { ...run, shell: "pwsh" },
  { run: "hatch run ${{ matrix.environment }}:lint" },
  { run: "hatch run +py=3.12 test:lint" },
])("unknown workflow context never borrows root flags: %j", async (step) => {
  const { hits } = await scan({ check: job([step]) }, { "pyproject.toml": defaultPip });
  expect(hits).toEqual([]);
});

test.each([
  '[tool.hatch.envs.default]\ntype="custom"\n',
  "[tool.hatch.envs.default]\ninstaller=42\n",
  '[tool.hatch.envs.default]\ntemplate="missing"\n',
  '[tool.hatch.envs.default]\ntemplate="other"\n[tool.hatch.envs.other]\ntemplate="default"\n',
  '[tool.hatch.envs.default]\ninstaller="pip"\ninstaller="uv"\n',
  "[tool.hatch.envs.default]\n[tool.hatch.envs.default]\n",
  '[tool.hatch.envs.default.overrides]\nplatform.installer="uv"\n',
  '[[tool.hatch.envs.default.matrix]]\npython=["3.12"]\n',
  '[tool.hatch]\nenvs={default={installer="pip"}}\n',
  '[tool.hatch.envs.default.installer]\nvalue="uv"\n',
])("unknown config is not diagnosed as pip: %s", async (config) => {
  const { hits } = await scan({ check: job([run]) }, { "pyproject.toml": `${project}\n${config}` });
  expect(hits).toEqual([]);
});

test("comments and multiline strings cannot exempt a pip environment", async () => {
  const { hits } = await scan(
    { check: job([run]) },
    {
      "pyproject.toml": `${defaultPip}# installer="uv"\nnotes='''\n[tool.hatch.envs.fake]\ninstaller="uv"\n'''\n`,
    },
  );
  expect(hits).toHaveLength(1);
});

test.each([
  "hatch build",
  "hatch publish",
  "hatch env show",
  "hatch run --help",
  "hatch shell --help",
])("non-environment-creation commands do not establish installer work: %s", async (text) => {
  const { hits } = await scan({ check: job([{ run: text }]) }, { "pyproject.toml": defaultPip });
  expect(hits).toEqual([]);
});

test("checkout path mapping is bounded; foreign checkout is not local config", async () => {
  const { hits } = await scan(
    {
      local: {
        "runs-on": "ubuntu-latest",
        steps: [
          { uses: "actions/checkout@v4", with: { path: "source" } },
          { ...run, "working-directory": "source/child" },
        ],
      },
      foreign: {
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "actions/checkout@v4", with: { repository: "someone/other" } }, run],
      },
    },
    { "pyproject.toml": defaultPip, "child/pyproject.toml": defaultPip },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "child"');
});

test("linked child configuration is not read or edited", async () => {
  const external = await dirs.create("apl-hatch-external-");
  await writeRepositoryFiles(external, { "hatch.toml": "[envs.default]\n" });
  const root = await dirs.create("apl-hatch-linked-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify({
      on: "push",
      jobs: { check: job([{ ...run, "working-directory": "child" }]) },
    }),
    "child/pyproject.toml": defaultPip,
  });
  await symlink(path.join(external, "hatch.toml"), path.join(root, "child/hatch.toml"));
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  expect(
    report.findings.filter(
      (f) => f.ruleId === "hatch-without-uv-installer" && f.scope !== "repository",
    ),
  ).toEqual([]);
});
