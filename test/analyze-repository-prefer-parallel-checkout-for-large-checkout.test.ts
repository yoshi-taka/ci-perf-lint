import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
const id = "prefer-parallel-checkout-for-large-checkout";
let largeRepo = "";
let smallRepo = "";

beforeAll(async () => {
  largeRepo = await tempDirs.create("apl-parallel-checkout-large-");
  await writeRepositoryFiles(largeRepo, {
    "package.json": '{"name":"large"}',
    ".github/workflows/ci.yml": "name: CI\non: push\njobs: {}\n",
  });
  await mkdir(path.join(largeRepo, "src"), { recursive: true });
  for (let index = 0; index < 1001; index++) {
    await writeFile(path.join(largeRepo, "src", `file-${index}.txt`), "x\n");
  }
  smallRepo = await tempDirs.create("apl-parallel-checkout-small-");
  await writeRepositoryFiles(smallRepo, {
    "package.json": '{"name":"small"}',
    ".github/workflows/ci.yml": "name: CI\non: push\njobs: {}\n",
  });
});

afterAll(() => tempDirs.cleanup());

async function analyzeWorkflow(workflow: string, repo = largeRepo) {
  await writeFile(path.join(repo, ".github/workflows/ci.yml"), workflow);
  const report = await analyzeRepository({
    cwd: repo,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === id);
}

async function fixtureWorkflow(name: "like" | "ok"): Promise<string> {
  const cwd =
    name === "like"
      ? fixtures.preferParallelCheckoutForLargeCheckoutLike
      : fixtures.preferParallelCheckoutForLargeCheckoutOk;
  return readFile(path.join(cwd, ".github/workflows/ci.yml"), "utf8");
}

test.each([
  ["like", 1],
  ["ok", 0],
] as const)("parallel checkout fixture %s", async (name, count) => {
  expect(await analyzeWorkflow(await fixtureWorkflow(name))).toHaveLength(count);
});

test("does not recommend on a small repository", async () => {
  expect(await analyzeWorkflow(await fixtureWorkflow("like"), smallRepo)).toHaveLength(0);
});

test("recognizes global/system checkout.workers configuration before checkout", async () => {
  for (const command of [
    "git config --global checkout.workers 0",
    "git config --global checkout.workers=2",
    "git config --system --add checkout.workers 0",
  ]) {
    const workflow = stringify({
      name: "CI",
      on: "push",
      jobs: {
        build: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: command }, { uses: "actions/checkout@v6" }],
        },
      },
    });
    expect(await analyzeWorkflow(workflow)).toHaveLength(0);
  }
});

test.each([
  { label: "workers=1", command: "git config --global checkout.workers 1" },
  { label: "local scope only", command: "git config checkout.workers 0" },
  { label: "after checkout", after: true, command: "git config --global checkout.workers 0" },
  { label: "read-only --get", command: "git config --global --get checkout.workers" },
])("does not treat $label as enabled parallel checkout", async ({ command, after }) => {
  const steps = [
    ...(after ? [] : [{ run: command }]),
    { uses: "actions/checkout@v6" },
    ...(after ? [{ run: command }] : []),
  ];
  const workflow = stringify({
    name: "CI",
    on: "push",
    jobs: { build: { "runs-on": "ubuntu-latest", steps } },
  });
  expect(await analyzeWorkflow(workflow)).toHaveLength(1);
});

test("respects sparse-checkout and explicit future checkout-workers input", async () => {
  for (const withValues of [{ "sparse-checkout": "src" }, { "checkout-workers": "0" }]) {
    const workflow = stringify({
      name: "CI",
      on: "push",
      jobs: {
        build: {
          "runs-on": "ubuntu-latest",
          steps: [{ uses: "actions/checkout@v6", with: withValues }],
        },
      },
    });
    expect(await analyzeWorkflow(workflow)).toHaveLength(0);
  }
});

test("skips Windows, self-hosted and disabled jobs", async () => {
  const workflow = stringify({
    name: "CI",
    on: "push",
    jobs: {
      windows: {
        "runs-on": "windows-latest",
        steps: [{ uses: "actions/checkout@v6" }],
      },
      selfHosted: {
        "runs-on": ["self-hosted", "linux"],
        steps: [{ uses: "actions/checkout@v6" }],
      },
      disabled: {
        "runs-on": "ubuntu-latest",
        if: false,
        steps: [{ uses: "actions/checkout@v6" }],
      },
    },
  });
  expect(await analyzeWorkflow(workflow)).toHaveLength(0);
});

test("emits one finding per job with multiple checkouts and covers macOS", async () => {
  const workflow = stringify({
    name: "CI",
    on: "push",
    jobs: {
      mac: {
        "runs-on": "macos-15",
        steps: [{ uses: "actions/checkout@v6" }, { uses: "actions/checkout@v6" }],
      },
      linux: {
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "actions/checkout@v6" }],
      },
    },
  });
  const findings = await analyzeWorkflow(workflow);
  expect(findings).toHaveLength(2);
  expect(findings[0]?.suggestion).toContain("checkout.workers 0");
  expect(findings[0]?.message).toContain("files");
});
