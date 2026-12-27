import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import {
  analyzeRepositoryForRule,
  createTempDirTracker,
  memoizedAnalyzeRepository,
  writeRepositoryFiles,
} from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(async () => {
  await tempDirs.cleanup();
});

const ruleId = "wasteful-package-install-in-container";

async function scan(steps: Record<string, unknown>[], container = "ubuntu:24.04") {
  const cwd = await tempDirs.create("apl-container-package-usage-");
  const source = stringify({
    name: "CI",
    on: "push",
    jobs: {
      build: {
        "runs-on": "ubuntu-latest",
        container,
        steps,
      },
    },
  });
  await writeRepositoryFiles(cwd, { ".github/workflows/ci.yml": source });
  return analyzeRepositoryForRule(
    { cwd, targetPath: ".", topCount: 100, mode: "strict" },
    { id: ruleId, severity: "warning" },
  );
}

function findingsFor(report: Awaited<ReturnType<typeof scan>>) {
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

describe("container package install usage evidence", () => {
  test.each([
    {
      name: "Fedora build dependencies consumed by configure and make",
      install: "dnf install -y gcc gcc-c++ libyaml-devel openssl-devel make ruby",
      steps: ["./configure --with-openssl --with-yaml", "make"],
    },
    {
      name: "autotools and compiler packages consumed by an opaque wrapped build",
      install:
        "dnf install -y autoconf automake binutils gcc git libffi-devel libtool libyaml-devel make ncurses-devel openssl-devel procps-ng readline-devel ruby ruby-devel shadow-utils zlib-devel",
      steps: ["runuser -u builder -- ./configure", "runuser -u builder -- make"],
    },
    {
      name: "runtime tools consumed by direct commands",
      install: "apt-get install -y shadow-utils procps-ng",
      steps: ["useradd --create-home builder", "ps aux"],
    },
    {
      name: "compiler package consumed by a direct compiler invocation",
      install: "apt-get install -y gcc",
      steps: ["gcc main.c -o main"],
    },
    {
      name: "dev library consumed by pkg-config",
      install: "apt-get install -y libyaml-dev",
      steps: ["pkg-config --exists yaml-0.1"],
    },
    {
      name: "dev library consumed by link flags",
      install: "apt-get install -y libssl-dev libyaml-dev",
      steps: ["gcc main.c -lssl -lcrypto -lyaml -o main"],
    },
    {
      name: "dev library consumed by header argument",
      install: "apt-get install -y libyaml-dev",
      steps: ["gcc -include yaml.h main.c -o main"],
    },
    {
      name: "package manager script may consume a compiler package",
      install: "apt-get install -y gcc",
      steps: ["npm ci"],
    },
    {
      name: "native build can invoke arbitrary installed tools",
      install: "apt-get install -y jq",
      steps: ["make -j4"],
    },
    {
      name: "normal package used directly bypasses build context",
      install: "apt-get install -y jq",
      steps: ["jq '.version' package.json"],
    },
  ])("does not flag: $name", async ({ install, steps }) => {
    const report = await scan([
      { name: "Install", run: install },
      ...steps.map((run) => ({ name: "Run", run })),
    ]);
    expect(findingsFor(report)).toEqual([]);
  });

  test.each([
    { name: "unused compiler package", install: "apt-get install -y gcc", steps: ["echo done"] },
    {
      name: "unused development libraries",
      install: "dnf install -y libyaml-devel openssl-devel",
      steps: ["echo done"],
    },
    {
      name: "dev library not used by the runtime CLI",
      install: "dnf install -y openssl-devel",
      steps: ["openssl version"],
    },
    {
      name: "ordinary CLI package after package manager tests",
      install: "apt-get install -y jq",
      steps: ["npm ci", "npm test"],
    },
    {
      name: "printed build commands are not execution evidence",
      install: "dnf install -y libyaml-devel",
      steps: ["echo 'make'", "printf '%s\\n' './configure --with-yaml'"],
    },
  ])("still flags: $name", async ({ install, steps }) => {
    const report = await scan([
      { name: "Install", run: install },
      ...steps.map((run) => ({ name: "Run", run })),
    ]);
    const findings = findingsFor(report);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.severity).toBe("warning");
  });

  test("Fedora build dependency fixture produces no finding", async () => {
    const report = await memoizedAnalyzeRepository({
      cwd: fixtures.containerPackageBuildDepsOk,
      targetPath: ".",
      topCount: 20,
      mode: "strict",
    });
    expect(findingsFor(report)).toEqual([]);
  });

  test("unused dev dependency fixture still reports the packages", async () => {
    const report = await memoizedAnalyzeRepository({
      cwd: fixtures.containerPackageDevUnusedLike,
      targetPath: ".",
      topCount: 20,
      mode: "strict",
    });
    const finding = findingsFor(report)[0];
    expect(finding).toBeDefined();
    expect(finding?.message).toContain("gcc");
    expect(finding?.message).toContain("libyaml-devel");
  });

  test("existing unused CLI fixture still reports jq", async () => {
    const report = await analyzeRepository({
      cwd: fixtures.wastefulPackageInstallInContainerLike,
      targetPath: ".",
      topCount: 20,
      mode: "strict",
    });
    const finding = findingsFor(report)[0];
    expect(finding?.message).toContain("jq");
  });
});
