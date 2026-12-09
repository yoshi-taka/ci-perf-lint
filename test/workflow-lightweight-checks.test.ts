import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { parseWorkflow } from "../src/workflow.ts";
import { getJobFacts, getWorkflowFacts } from "../src/rules/shared/workflow-analysis.ts";
import { fixtures } from "./fixtures.ts";
import {
  createTempDirTracker,
  getWorkflowFocusedFixtureReport,
  writeRepositoryFiles,
} from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

function workflow(jobs: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return parseWorkflow(
    "/repo/.github/workflows/ci.yml",
    "/repo",
    stringify({ name: "CI", on: "pull_request", jobs, ...extra }),
  );
}

function job(steps: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return { "runs-on": "ubuntu-latest", steps, ...extra };
}

const cases: [string, Record<string, unknown>[], boolean][] = [
  ["shfmt", [{ run: "shfmt -d ." }], true],
  ["gofmt", [{ run: "gofmt -l ." }], true],
  ["typos", [{ run: "typos ." }], true],
  ["cargo fmt", [{ run: "cargo fmt --all -- --check" }], true],
  ["ruff format", [{ run: "ruff format --check ." }], true],
  ["black", [{ run: "black --check ." }], true],
  ["psf black action", [{ uses: "psf/black@stable" }], true],
  ["pip black bootstrap", [{ run: "pip install black==24.4.0" }, { run: "black --check ." }], true],
  [
    "pip black bootstrap with another package",
    [{ run: "pip install black requests" }, { run: "black --check ." }],
    false,
  ],
  [
    "pip black bootstrap without black",
    [{ run: "pip install black==24.4.0" }, { run: "shfmt -d ." }],
    false,
  ],
  [
    "terraform fmt check",
    [{ uses: "hashicorp/setup-terraform@v3" }, { run: "terraform fmt -check -recursive ." }],
    true,
  ],
  [
    "terraform fmt write",
    [{ uses: "hashicorp/setup-terraform@v3" }, { run: "terraform fmt -recursive ." }],
    false,
  ],
  ["display is not work", [{ run: 'echo "shfmt -d ."' }], false],
  ["comments are not work", [{ run: "# shfmt -d ." }], false],
  ["names are not exclusions", [{ name: "Check Formatting", run: "./check.sh" }], false],
  ["task runner is opaque", [{ run: "pnpm run shfmt" }], false],
  ["unknown action", [{ uses: "example/format@v1" }], false],
  ["unknown action mixed in", [{ run: "shfmt -d ." }, { uses: "example/test@v1" }], false],
  ["shell-checker action", [{ uses: "luizm/action-sh-checker@master" }], true],
  ["typos action", [{ uses: "crate-ci/typos@v1" }], true],
  [
    "action hook",
    [
      {
        uses: "luizm/action-sh-checker@master",
        with: { sh_checker_pre_commit_command: "make test" },
      },
    ],
    false,
  ],
  [
    "no enabled check",
    [
      {
        uses: "luizm/action-sh-checker@master",
        with: { sh_checker_shellcheck_disable: true, sh_checker_shfmt_disable: true },
      },
    ],
    false,
  ],
  ["mixed tests", [{ run: "shfmt -d . && make test-iam" }], false],
  ["mixed native build", [{ run: "go build ./...\ngofmt -l ." }], false],
  ["mixed package install", [{ run: "npm ci\nprettier --check ." }], false],
  ["mixed publish", [{ run: "shfmt -d .\nnpm publish" }], false],
  ["hidden substitution", [{ run: 'shfmt "$(make test)"' }], false],
  ["dynamic command", [{ run: "shfmt .\n${{ inputs.command }}" }], false],
  ["unsupported shell", [{ shell: "pwsh", run: "shfmt ." }], false],
  ["heredoc", [{ run: "shfmt .\nbash <<EOF\nmake test\nEOF" }], false],
  ["built formatter", [{ run: "go build -v -o ns ./cmd/ns\n./ns fmt --all --check" }], true],
  [
    "built license checker",
    [{ run: "go build -v -o nsdev ./cmd/nsdev" }, { run: "./nsdev debug update-license --check" }],
    true,
  ],
  ["unmatched binary", [{ run: "go build -o ns ./cmd/ns\n./other fmt --all --check" }], false],
  ["unused build", [{ run: "go build -o ns ./cmd/ns\nshfmt -d ." }], false],
  [
    "binary used for tests",
    [{ run: "go build -o ns ./cmd/ns\n./ns fmt --all --check\n./ns test" }],
    false,
  ],
  [
    "different directories",
    [
      { run: "go build -o ns ./cmd/ns", "working-directory": "tools" },
      { run: "./ns fmt --check", "working-directory": "app" },
    ],
    false,
  ],
  ["different package", [{ run: "go build -o ns ./cmd/server\n./ns fmt --check" }], false],
  [
    "conditional build",
    [{ if: "inputs.build", run: "go build -o ns ./cmd/ns" }, { run: "./ns fmt --check" }],
    false,
  ],
  ["binary before build", [{ run: "./ns fmt --check\ngo build -o ns ./cmd/ns" }], false],
  [
    "conditional shell build",
    [{ run: "false && go build -o ns ./cmd/ns\n./ns fmt --check" }],
    false,
  ],
  ["background build", [{ run: "go build -o ns ./cmd/ns &\n./ns fmt --check" }], false],
  [
    "cache can replace built binary",
    [
      { run: "go build -o ns ./cmd/ns" },
      { uses: "actions/cache/restore@v4", with: { path: "ns", key: "tool" } },
      { run: "./ns fmt --check" },
    ],
    false,
  ],
  ["artifact publication", [{ run: "shfmt ." }, { uses: "actions/upload-artifact@v4" }], false],
  ["setup only", [{ uses: "actions/setup-go@v5" }], false],
  ["setup and check", [{ uses: "actions/setup-go@v5" }, { run: "gofmt -l ." }], true],
];

test.each(cases)("known lightweight exclusion: %s", (_name, steps, excluded) => {
  const wf = workflow({ build: job(steps) });
  const facts = getWorkflowFacts(wf);
  const jf = getJobFacts(wf.jobs[0]!);
  expect(jf.isLightweightCheckOnly).toBe(excluded);
  expect(jf.isHeavyJob).toBe(!excluded);
  expect(jf.heavyEvidence.isHeavy).toBe(jf.isHeavyJob);
  expect(facts.isHeavyWorkflow).toBe(!excluded);
  expect(facts.heavyWorkflowEvidence.isHeavy).toBe(facts.isHeavyWorkflow);
});

test.each([
  ["services", { services: { db: { image: "postgres" } } }],
  ["container", { container: "ubuntu:latest" }],
  ["matrix", { strategy: { matrix: { version: [1, 2, 3, 4, 5, 6] } } }],
] as const)("resource-heavy %s does not establish a lightweight exclusion", (_name, extra) => {
  const wf = workflow({ build: job([{ run: "shfmt ." }], extra) });
  expect(getWorkflowFacts(wf).isHeavyWorkflow).toBe(true);
});

test("workflow name cannot reintroduce heavy for check-only jobs", () => {
  const wf = workflow({
    build: job([{ run: "shfmt ." }]),
    test: job([{ run: "gofmt -l ." }]),
  });
  const facts = getWorkflowFacts(wf);
  expect(facts.isHeavyWorkflow).toBe(false);
  expect(facts.heavyWorkflowEvidence.heavyJobCount).toBe(0);
});

test("one lightweight job cannot hide a separate test job", () => {
  const wf = workflow({
    format: job([{ run: "shfmt ." }]),
    test: job([{ run: "make test-iam" }]),
  });
  const facts = getWorkflowFacts(wf);
  expect(facts.isHeavyWorkflow).toBe(true);
  expect(facts.heavyWorkflowEvidence.matchedJobNames).toEqual(["test"]);
});

test("an unknown job prevents workflow-level exemption", () => {
  const wf = workflow(
    {
      lint: job([{ run: "shfmt ." }]),
      other: job([{ run: "./unknown.sh" }]),
    },
    { name: "Checks" },
  );
  expect(getWorkflowFacts(wf).isHeavyWorkflow).toBe(true);
});

test("statically disabled work does not veto the check-only workflow exemption", () => {
  const wf = workflow({
    format: job([{ run: "shfmt ." }]),
    test: job([{ run: "make test-iam" }], { if: false }),
  });
  expect(getWorkflowFacts(wf).isHeavyWorkflow).toBe(false);
});

test("workflow shell defaults invalidate premature job-only exclusion", () => {
  const wf = workflow(
    { build: job([{ run: "shfmt ." }]) },
    { defaults: { run: { shell: "pwsh" } } },
  );
  getJobFacts(wf.jobs[0]!);
  expect(getWorkflowFacts(wf).isHeavyWorkflow).toBe(true);
  expect(getJobFacts(wf.jobs[0]!).isHeavyJob).toBe(true);
});

const heavyGateRules = [
  "missing-paths-filter",
  "missing-path-ignore-for-non-code",
  "missing-concurrency",
  "missing-timeout-minutes",
] as const;

test.each([
  ["black bootstrap fixture", fixtures.blackCheckLightweightOk],
  ["psf/black action fixture", fixtures.psfBlackActionLightweightOk],
  ["terraform fmt -check fixture", fixtures.terraformFmtCheckLightweightOk],
])("formatter-only fixture stays out of heavy-gated rules: %s", async (_name, fixture) => {
  const report = await getWorkflowFocusedFixtureReport(fixture, {
    targetPath: ".",
    topCount: 100,
    mode: "exploratory",
  });
  for (const ruleId of heavyGateRules) {
    expect(report.findings.some((f) => f.ruleId === ruleId)).toBe(false);
  }
});

test("side-effect-only workflow gets no missing-concurrency advice", async () => {
  const report = await getWorkflowFocusedFixtureReport(fixtures.notificationSideEffectOnlyOk, {
    targetPath: ".",
    topCount: 100,
    mode: "exploratory",
  });
  expect(report.findings.some((f) => f.ruleId === "missing-concurrency")).toBe(false);
});

test("mixed workflow scopes concurrency advice to validation jobs only", async () => {
  const cwd = await tempDirs.create("apl-side-effect-mixed-");
  await writeRepositoryFiles(cwd, {
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "pull_request",
      jobs: {
        test: { "runs-on": "ubuntu-latest", steps: [{ run: "make test" }] },
        notify: {
          "runs-on": "ubuntu-latest",
          steps: [
            { uses: "actions/checkout@v4" },
            { uses: "slackapi/slack-github-action@v1.27.0", with: { payload: "{}" } },
          ],
        },
      },
    }),
  });
  const report = await getWorkflowFocusedFixtureReport(cwd, {
    targetPath: ".",
    topCount: 100,
    mode: "exploratory",
  });
  const finding = report.findings.find((f) => f.ruleId === "missing-concurrency");
  expect(finding?.severity).toBe("warning");
  expect(finding?.why).toContain('validation job(s) "test"');
  expect(finding?.why).toContain('side-effect-only job(s) "notify"');
  expect(finding?.aiHandoff).toContain('validation job(s) "test"');
});
