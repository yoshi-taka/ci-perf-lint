import { afterAll, expect, test } from "bun:test";
import path from "node:path";
import { stringify } from "yaml";
import { fixtures } from "./fixtures.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const id = "prefer-parallel-submodule-fetch";
const rule = { id, severity: "warning" } as const;
const tempDirs = createTempDirTracker();
let counter = 0;

const GITMODULES_TWO = `[submodule "vendor/a"]
\tpath = vendor/a
\turl = https://example.com/a.git
[submodule "vendor/b"]
\tpath = vendor/b
\turl = https://example.com/b.git
`;
const GITMODULES_ONE = `[submodule "vendor/a"]
\tpath = vendor/a
\turl = https://example.com/a.git
`;

afterAll(() => tempDirs.cleanup());

function workflowWithJob(job: Record<string, unknown>, extraJobs: Record<string, unknown> = {}) {
  return stringify({
    name: "CI",
    on: "push",
    jobs: { build: job, ...extraJobs },
  });
}

async function analyzeWorkflow(
  workflow: string,
  gitmodules: string | null = GITMODULES_TWO,
): Promise<number> {
  counter += 1;
  const cwd = await tempDirs.create(`apl-submodule-fetch-${counter}-`);
  const files: Record<string, string> = { ".github/workflows/ci.yml": workflow };
  if (gitmodules !== null) {
    files[".gitmodules"] = gitmodules;
  }
  await writeRepositoryFiles(cwd, files);
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    rule,
  );
  return report.findings.filter((finding) => finding.ruleId === id).length;
}

test.each([
  ["prefer-parallel-submodule-fetch-like", 1],
  ["prefer-parallel-submodule-fetch-ok", 0],
  ["prefer-parallel-submodule-fetch-single-submodule-ok", 0],
] as const)("fixture %s emits %i findings", async (fixtureName, expected) => {
  const cwd = path.resolve("test/fixtures", fixtureName);
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    rule,
  );
  const findings = report.findings.filter((finding) => finding.ruleId === id);
  expect(findings).toHaveLength(expected);
  if (expected > 0) {
    expect(findings[0]?.severity).toBe("warning");
    expect(findings[0]?.confidence).toBe("medium");
    expect(findings[0]?.location.path).toBe(".github/workflows/ci.yml");
    expect(findings[0]?.message).toContain('Job "build"');
    expect(findings[0]?.message).toContain("2 submodules");
    expect(findings[0]?.suggestion).toContain("submodule.fetchJobs");
    expect(fixtures.preferParallelSubmoduleFetchLike).toContain(
      "prefer-parallel-submodule-fetch-like",
    );
  }
});

test.each([
  { label: "true boolean input", withValues: { submodules: "recursive" } },
  { label: "string true input", withValues: { submodules: "true" } },
  { label: "uppercase recursive input", withValues: { submodules: "Recursive" } },
])("flags actions/checkout with $label", async ({ withValues }) => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [{ uses: "actions/checkout@v7", with: withValues }],
  });
  expect(await analyzeWorkflow(workflow)).toBe(1);
});

test("flags boolean submodules: true", async () => {
  const workflow = stringify({
    name: "CI",
    on: "push",
    jobs: {
      build: {
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "actions/checkout@v7", with: { submodules: true } }],
      },
    },
  });
  expect(await analyzeWorkflow(workflow)).toBe(1);
});

test.each([
  { label: "submodules false", withValues: { submodules: "false" } },
  { label: "no submodules input", withValues: {} },
  { label: "expressions are unresolved", withValues: { submodules: "${{ inputs.submodules }}" } },
])("does not flag checkout with $label", async ({ withValues }) => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [{ uses: "actions/checkout@v7", with: withValues }],
  });
  expect(await analyzeWorkflow(workflow)).toBe(0);
});

test("does not flag non-actions checkouts", async () => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [{ uses: "useblacksmith/checkout@v2", with: { submodules: "recursive" } }],
  });
  expect(await analyzeWorkflow(workflow)).toBe(0);
});

test("does not flag when .gitmodules is missing or has only one entry", async () => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [{ uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
  });
  expect(await analyzeWorkflow(workflow, null)).toBe(0);
  expect(await analyzeWorkflow(workflow, GITMODULES_ONE)).toBe(0);
});

test.each([
  "git config --global submodule.fetchJobs 0",
  "git config --global submodule.fetchJobs=2",
  "git config --global --add submodule.fetchJobs 8",
  "git config --system submodule.fetchJobs 4",
])("suppresses when an earlier step runs %s", async (command) => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [{ run: command }, { uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
  });
  expect(await analyzeWorkflow(workflow)).toBe(0);
});

test("suppresses when an earlier git submodule update uses --jobs >= 2 or 0", async () => {
  for (const command of [
    "git submodule update --init --recursive --jobs 4",
    "git submodule update --init --recursive -j 0",
    "git submodule update --init --jobs=2",
    "git submodule update --init -j4",
  ]) {
    const workflow = workflowWithJob({
      "runs-on": "ubuntu-latest",
      steps: [{ run: command }, { uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
    });
    expect(await analyzeWorkflow(workflow)).toBe(0);
  }
});

test.each([
  { label: "value 1", command: "git config --global submodule.fetchJobs 1" },
  { label: "local scope", command: "git config submodule.fetchJobs 0" },
  { label: "after checkout", after: true, command: "git config --global submodule.fetchJobs 0" },
  { label: "read-only --get", command: "git config --global --get submodule.fetchJobs" },
  { label: "printed example", command: "echo 'git config --global submodule.fetchJobs 0'" },
  { label: "unset", command: "git config --global --unset submodule.fetchJobs" },
  { label: "jobs 1", command: "git submodule update --init --jobs 1" },
])("does not treat $label as parallel fetch configuration", async ({ command, after }) => {
  const steps = [
    ...(after ? [] : [{ run: command }]),
    { uses: "actions/checkout@v7", with: { submodules: "recursive" } },
    ...(after ? [{ run: command }] : []),
  ];
  const workflow = workflowWithJob({ "runs-on": "ubuntu-latest", steps });
  expect(await analyzeWorkflow(workflow)).toBe(1);
});

test("last visible setting wins", async () => {
  const checkout = { uses: "actions/checkout@v7", with: { submodules: "recursive" } };
  const disabledAfterEnabled = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      { run: "git config --global submodule.fetchJobs 0" },
      { run: "git config --global submodule.fetchJobs 1" },
      checkout,
    ],
  });
  const enabledAfterDisabled = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      { run: "git config --global submodule.fetchJobs 1" },
      { run: "git config --global submodule.fetchJobs 0" },
      checkout,
    ],
  });
  expect(await analyzeWorkflow(disabledAfterEnabled)).toBe(1);
  expect(await analyzeWorkflow(enabledAfterDisabled)).toBe(0);
});

test("visible GIT_CONFIG_* env config suppresses at workflow, job and checkout step scope", async () => {
  const checkout = { uses: "actions/checkout@v7", with: { submodules: "recursive" } };
  const env = {
    GIT_CONFIG_COUNT: 1,
    GIT_CONFIG_KEY_0: "submodule.fetchJobs",
    GIT_CONFIG_VALUE_0: 8,
  };
  const workflowLevel = stringify({
    name: "CI",
    on: "push",
    env,
    jobs: {
      build: { "runs-on": "ubuntu-latest", steps: [checkout] },
    },
  });
  const jobLevel = workflowWithJob({
    "runs-on": "ubuntu-latest",
    env,
    steps: [checkout],
  });
  const stepLevel = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [{ ...checkout, env }],
  });
  const indexed = workflowWithJob({
    "runs-on": "ubuntu-latest",
    env: {
      GIT_CONFIG_COUNT: 2,
      GIT_CONFIG_KEY_0: "core.autocrlf",
      GIT_CONFIG_VALUE_0: "false",
      GIT_CONFIG_KEY_1: "submodule.fetchJobs",
      GIT_CONFIG_VALUE_1: "4",
    },
    steps: [checkout],
  });
  const dynamic = workflowWithJob({
    "runs-on": "ubuntu-latest",
    env: {
      GIT_CONFIG_COUNT: 1,
      GIT_CONFIG_KEY_0: "submodule.fetchJobs",
      GIT_CONFIG_VALUE_0: "${{ env.JOBS }}",
    },
    steps: [checkout],
  });
  expect(await analyzeWorkflow(workflowLevel)).toBe(0);
  expect(await analyzeWorkflow(jobLevel)).toBe(0);
  expect(await analyzeWorkflow(stepLevel)).toBe(0);
  expect(await analyzeWorkflow(indexed)).toBe(0);
  expect(await analyzeWorkflow(dynamic)).toBe(0);
});

test.each([
  {
    label: "value 1",
    env: { GIT_CONFIG_COUNT: 1, GIT_CONFIG_KEY_0: "submodule.fetchJobs", GIT_CONFIG_VALUE_0: 1 },
  },
  {
    label: "count 0",
    env: { GIT_CONFIG_COUNT: 0, GIT_CONFIG_KEY_0: "submodule.fetchJobs", GIT_CONFIG_VALUE_0: 8 },
  },
  {
    label: "missing count",
    env: { GIT_CONFIG_KEY_0: "submodule.fetchJobs", GIT_CONFIG_VALUE_0: 8 },
  },
  {
    label: "different key",
    env: { GIT_CONFIG_COUNT: 1, GIT_CONFIG_KEY_0: "core.autocrlf", GIT_CONFIG_VALUE_0: "false" },
  },
])("does not treat env config with $label as parallel fetch", async ({ env }) => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    env,
    steps: [{ uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
  });
  expect(await analyzeWorkflow(workflow)).toBe(1);
});

test("checkout env overrides an earlier global git config", async () => {
  const checkout = { uses: "actions/checkout@v7", with: { submodules: "recursive" } };
  const disabledByEnv = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      { run: "git config --global submodule.fetchJobs 0" },
      {
        ...checkout,
        env: {
          GIT_CONFIG_COUNT: 1,
          GIT_CONFIG_KEY_0: "submodule.fetchJobs",
          GIT_CONFIG_VALUE_0: 1,
        },
      },
    ],
  });
  const enabledByEnv = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      { run: "git config --global submodule.fetchJobs 1" },
      {
        ...checkout,
        env: {
          GIT_CONFIG_COUNT: 1,
          GIT_CONFIG_KEY_0: "submodule.fetchJobs",
          GIT_CONFIG_VALUE_0: 4,
        },
      },
    ],
  });
  expect(await analyzeWorkflow(disabledByEnv)).toBe(1);
  expect(await analyzeWorkflow(enabledByEnv)).toBe(0);
});

test("earlier GITHUB_ENV write of GIT_CONFIG_* suppresses the checkout", async () => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      {
        run: [
          'echo "GIT_CONFIG_COUNT=1" >> "$GITHUB_ENV"',
          'echo "GIT_CONFIG_KEY_0=submodule.fetchJobs" >> "$GITHUB_ENV"',
          'echo "GIT_CONFIG_VALUE_0=4" >> "$GITHUB_ENV"',
        ].join("\n"),
      },
      { uses: "actions/checkout@v7", with: { submodules: "recursive" } },
    ],
  });
  expect(await analyzeWorkflow(workflow)).toBe(0);
});

test("opaque dynamic config value is conservative and suppresses", async () => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      { run: "git config --global submodule.fetchJobs ${{ env.JOBS }}" },
      { uses: "actions/checkout@v7", with: { submodules: "recursive" } },
    ],
  });
  expect(await analyzeWorkflow(workflow)).toBe(0);
});

test("ignores disabled configuration steps and disabled checkout steps", async () => {
  const disabledConfig = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      { if: false, run: "git config --global submodule.fetchJobs 0" },
      { uses: "actions/checkout@v7", with: { submodules: "recursive" } },
    ],
  });
  const disabledCheckout = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [{ if: false, uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
  });
  expect(await analyzeWorkflow(disabledConfig)).toBe(1);
  expect(await analyzeWorkflow(disabledCheckout)).toBe(0);
});

test.each([
  { label: "windows", runsOn: "windows-latest" },
  { label: "self-hosted", runsOn: ["self-hosted", "linux"] },
  { label: "unresolved matrix expression", runsOn: "${{ matrix.os }}" },
  { label: "container", runsOn: "ubuntu-latest", container: "ubuntu:24.04" },
])("skips unsupported context: $label", async ({ runsOn, container }) => {
  const workflow = workflowWithJob({
    "runs-on": runsOn,
    ...(container ? { container } : {}),
    steps: [{ uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
  });
  expect(await analyzeWorkflow(workflow)).toBe(0);
});

test("supports statically known matrix runners with a hosted Linux/macOS leg", async () => {
  const checkout = { uses: "actions/checkout@v7", with: { submodules: "recursive" } };
  const mixed = workflowWithJob({
    "runs-on": "${{ matrix.os }}",
    strategy: { matrix: { os: ["ubuntu-latest", "macos-latest", "windows-latest"] } },
    steps: [checkout],
  });
  const windowsOnly = workflowWithJob({
    "runs-on": "${{ matrix.os }}",
    strategy: { matrix: { os: ["windows-latest", "windows-2022"] } },
    steps: [checkout],
  });
  expect(await analyzeWorkflow(mixed)).toBe(1);
  expect(await analyzeWorkflow(windowsOnly)).toBe(0);
});

test("skips disabled jobs and reusable-workflow jobs, flags hosted macOS", async () => {
  const workflow = stringify({
    name: "CI",
    on: "push",
    jobs: {
      disabled: {
        "runs-on": "ubuntu-latest",
        if: false,
        steps: [{ uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
      },
      reusable: {
        uses: "./.github/workflows/other.yml",
      },
      mac: {
        "runs-on": "macos-15",
        steps: [{ uses: "actions/checkout@v7", with: { submodules: "recursive" } }],
      },
    },
  });
  expect(await analyzeWorkflow(workflow)).toBe(1);
});

test("emits one finding per job even with multiple checkout steps", async () => {
  const workflow = stringify({
    name: "CI",
    on: "push",
    jobs: {
      build: {
        "runs-on": "ubuntu-latest",
        steps: [
          { uses: "actions/checkout@v7", with: { submodules: "recursive" } },
          { uses: "actions/checkout@v7", with: { submodules: true } },
        ],
      },
    },
  });
  counter += 1;
  const cwd = await tempDirs.create("apl-submodule-fetch-multi-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": workflow,
    ".gitmodules": GITMODULES_TWO,
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    rule,
  );
  const findings = report.findings.filter((finding) => finding.ruleId === id);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("2 checkouts with submodules");
});

test("a configured checkout does not hide a later unconfigured checkout", async () => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      { uses: "actions/checkout@v7", with: { submodules: "recursive" } },
      { run: "git config --global submodule.fetchJobs 0" },
      { uses: "actions/checkout@v7", with: { submodules: "recursive" } },
    ],
  });
  expect(await analyzeWorkflow(workflow)).toBe(1);
});

test("flags standard hosted runner with shell noise", async () => {
  const workflow = workflowWithJob({
    "runs-on": "ubuntu-latest",
    steps: [
      { run: "echo done" },
      { uses: "actions/checkout@v7", with: { submodules: "recursive" } },
    ],
  });
  expect(await analyzeWorkflow(workflow)).toBe(1);
});
