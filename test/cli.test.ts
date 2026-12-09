import { testTempRoot } from "./temp-root.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { runCli } from "../src/main.ts";
import { fixtures } from "./fixtures.ts";
import {
  createLogger,
  createTempDirTracker,
  memoizedRunCliCapture,
  writeRepositoryFiles,
} from "./helpers.ts";

const tempDirs = createTempDirTracker();

afterEach(async () => {
  await tempDirs.cleanup();
});

describe("runCli", () => {
  test("shows selected workflows without running the audit", async () => {
    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [".", "--show-workflows"],
      fixtures.sampleRepo,
    );

    expect(exitCode).toBe(0);
    expect(errors).toHaveLength(0);
    expect(lines[0]).toContain("Workflows selected:");
    expect(lines[0]).toContain(".github/workflows/ci.yml");
    expect(lines[0]).toContain(".github/workflows/docs.yml");
    expect(lines[0]).toContain("Total: 2 workflows");
  });

  test("shows selected workflows for a direct workflows directory path", async () => {
    const { exitCode, lines } = await memoizedRunCliCapture(
      ["--show-workflows", path.join(fixtures.geminiCli, ".github", "workflows")],
      process.cwd(),
    );

    expect(exitCode).toBe(0);
    expect(lines[0]).toContain("Workflows selected:");
    expect(lines[0]).toContain(".github/workflows/chained_e2e.yml");
    expect(lines[0]).toContain("Total: 45 workflows");
  });

  test("returns an error for a missing target path with show-workflows", async () => {
    const { logger, lines, errors } = createLogger();
    const missingPath = path.join(testTempRoot(), "apl-missing-show-workflows-path");

    const exitCode = await runCli(["--show-workflows", missingPath], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors).toEqual([`Target path not found: ${missingPath}`]);
  });

  test("emits timing lines to stderr when enabled", async () => {
    const { logger, lines, errors } = createLogger();
    const originalValue = process.env.CI_PERF_LINT_TIMINGS;
    const originalWrite = process.stderr.write.bind(process.stderr);
    const stderrLines: string[] = [];

    process.env.CI_PERF_LINT_TIMINGS = "1";
    process.stderr.write = (chunk: string | Uint8Array) => {
      stderrLines.push(String(chunk));
      return true;
    };

    try {
      const exitCode = await runCli(
        [fixtures.cleanNoFindings, "--format", "json"],
        process.cwd(),
        logger,
      );

      expect(exitCode).toBe(0);
      expect(lines).toHaveLength(1);
      expect(errors).toHaveLength(0);
      expect(stderrLines.some((line) => line.includes("[timing] analyzeRepository"))).toBe(true);
      expect(stderrLines.some((line) => line.includes("[timing] runCli="))).toBe(true);
    } finally {
      process.stderr.write = originalWrite;
      if (originalValue === undefined) {
        delete process.env.CI_PERF_LINT_TIMINGS;
      } else {
        process.env.CI_PERF_LINT_TIMINGS = originalValue;
      }
    }
  });

  test("accepts a direct workflow file path", async () => {
    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [path.join(fixtures.sampleRepo, ".github", "workflows", "ci.yml"), "--format", "text"],
      process.cwd(),
    );

    expect(exitCode).toBe(1);
    expect(errors).toHaveLength(0);
    expect(lines[0]).toContain("ci-perf-lint");
    expect(lines[0]).toContain("Workflows scanned: 1");
    expect(lines[0]).toContain("deep-checkout-without-need");
  });

  test("shows only the selected workflow when show-workflows receives a direct workflow file path", async () => {
    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [path.join(fixtures.sampleRepo, ".github", "workflows", "ci.yml"), "--show-workflows"],
      process.cwd(),
    );

    expect(exitCode).toBe(0);
    expect(errors).toHaveLength(0);
    expect(lines[0]).toContain("Workflows selected:");
    expect(lines[0]).toContain(".github/workflows/ci.yml");
    expect(lines[0]).not.toContain(".github/workflows/docs.yml");
    expect(lines[0]).toContain("Total: 1 workflow");
  });

  test("shows a direct GitLab CI file with show-workflows", async () => {
    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [path.join(fixtures.gitlabCiTimeoutLike, ".gitlab-ci.yml"), "--show-workflows"],
      process.cwd(),
    );

    expect(exitCode).toBe(0);
    expect(errors).toHaveLength(0);
    expect(lines[0]).toContain("Workflows selected:");
    expect(lines[0]).toContain(".gitlab-ci.yml");
    expect(lines[0]).toContain("Total: 1 workflow");
  });

  test("shows Buildkite pipeline.json files during workflow selection", async () => {
    const fixtureRoot = await tempDirs.create("apl-buildkite-json-show-");
    const buildkiteDir = path.join(fixtureRoot, ".buildkite");
    await mkdir(buildkiteDir, { recursive: true });
    await writeFile(path.join(buildkiteDir, "pipeline.json"), '{ "steps": [] }\n');

    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [fixtureRoot, "--show-workflows"],
      process.cwd(),
    );

    expect(exitCode).toBe(0);
    expect(errors).toHaveLength(0);
    expect(lines[0]).toContain(".buildkite/pipeline.json");
    expect(lines[0]).toContain("Total: 1 workflow");
  });

  test("can render only workflow findings", async () => {
    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [fixtures.barrelFileLike, "--workflow-only", "--findings-only", "--format", "json"],
      process.cwd(),
    );

    const findings = JSON.parse(lines[0] ?? "[]") as { scope?: string }[];

    expect(exitCode).toBe(1);
    expect(errors).toHaveLength(0);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.scope !== "repository")).toBe(true);
  });

  test("can render only repository-wide findings", async () => {
    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [fixtures.barrelFileLike, "--repository-only", "--findings-only", "--format", "json"],
      process.cwd(),
    );

    const findings = JSON.parse(lines[0] ?? "[]") as { scope?: string }[];

    expect(exitCode).toBe(1);
    expect(errors).toHaveLength(0);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.scope === "repository")).toBe(true);
  });

  test("applies --top to --findings-only output", async () => {
    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [fixtures.barrelFileLike, "--findings-only", "--format", "json", "--top", "1"],
      process.cwd(),
    );

    const findings = JSON.parse(lines[0] ?? "[]") as unknown[];

    expect(exitCode).toBe(1);
    expect(errors).toHaveLength(0);
    expect(findings).toHaveLength(1);
  });

  test("accepts unique option prefixes", async () => {
    const { exitCode, lines, errors } = await memoizedRunCliCapture(
      [fixtures.barrelFileLike, "--repo", "--find", "--form", "json"],
      process.cwd(),
    );

    const findings = JSON.parse(lines[0] ?? "[]") as { scope?: string }[];

    expect(exitCode).toBe(1);
    expect(errors).toEqual([
      "Resolved option --repo as --repository-only",
      "Resolved option --find as --findings-only",
      "Resolved option --form as --format",
    ]);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.scope === "repository")).toBe(true);
  });

  test("rejects ambiguous option prefixes", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli(["--show"], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors).toEqual([
      "ambiguous option: --show (could be --show-workflows, --show-all-locations)",
    ]);
  });

  test("rejects conflicting finding scope flags", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli(["--workflow-only", "--repository-only"], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors).toEqual(["--workflow-only and --repository-only cannot be used together"]);
  });

  test("returns an error for a missing target path", async () => {
    const { logger, lines, errors } = createLogger();
    const missingPath = path.join(testTempRoot(), "apl-missing-target-path");

    const exitCode = await runCli([missingPath], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors).toEqual([`Target path not found: ${missingPath}`]);
  });

  test("rejects multiple positional target paths", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli(
      [fixtures.sampleRepo, fixtures.cleanNoFindings, "--show-workflows"],
      process.cwd(),
      logger,
    );

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors).toEqual([`Unexpected extra positional argument: ${fixtures.cleanNoFindings}`]);
  });

  test("rejects a second positional target path after a dot path", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli([".", "extra", "--show-workflows"], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors).toEqual(["Unexpected extra positional argument: extra"]);
  });

  test("warns when a workflow file cannot be parsed without failing a clean valid workflow", async () => {
    const fixtureRoot = await tempDirs.create("apl-invalid-workflow-");
    const workflowDir = path.join(fixtureRoot, ".github", "workflows");
    await mkdir(workflowDir, { recursive: true });
    await writeFile(
      path.join(fixtureRoot, "package.json"),
      '{"name":"invalid-workflow-fixture"}\n',
    );
    await writeFile(
      path.join(workflowDir, "ok.yml"),
      [
        "name: ok",
        "on: push",
        "concurrency: ci",
        "jobs:",
        "  test:",
        "    runs-on: ubuntu-latest",
        "    timeout-minutes: 10",
      ].join("\n"),
    );
    await writeFile(
      path.join(workflowDir, "bad.yml"),
      ["name: broken", "on: push", "jobs:", "  bad: ["].join("\n"),
    );

    const { logger, errors } = createLogger();
    const exitCode = await runCli([fixtureRoot], process.cwd(), logger);

    expect(exitCode).toBe(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("Warning: Failed to parse workflow");
    expect(errors[0]).toContain("bad.yml");
  });

  test("rejects invalid --format value", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli(
      [fixtures.sampleRepo, "--format", "invalid"],
      process.cwd(),
      logger,
    );

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors[0]).toContain("Unsupported format: invalid");
  });

  test("rejects invalid --mode value", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli(
      [fixtures.sampleRepo, "--mode", "invalid"],
      process.cwd(),
      logger,
    );

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors[0]).toContain("Unsupported mode: invalid");
  });

  test("rejects invalid --fail-on value", async () => {
    const { logger, errors } = createLogger();

    const exitCode = await runCli(
      [fixtures.sampleRepo, "--fail-on", "invalid"],
      process.cwd(),
      logger,
    );

    expect(exitCode).toBe(2);
    expect(errors[0]).toContain("Unsupported fail-on severity: invalid");
  });

  test.each([
    { name: "--fail-on none", args: ["--fail-on", "none"], expected: 0 },
    { name: "--fail-on error", args: ["--fail-on", "error"], expected: 0 },
    { name: "--fail-on warning", args: ["--fail-on", "warning"], expected: 1 },
    { name: "--fail-on suggestion", args: ["--fail-on", "suggestion"], expected: 1 },
    { name: "--exit-zero", args: ["--exit-zero"], expected: 0 },
    {
      name: "--exit-zero takes precedence over --fail-on",
      args: ["--fail-on", "warning", "--exit-zero"],
      expected: 0,
    },
    {
      name: "--top does not change the exit code",
      args: ["--top", "1", "--fail-on", "warning"],
      expected: 1,
    },
  ])("exit code with $name", async ({ args, expected }) => {
    const { exitCode } = await memoizedRunCliCapture([fixtures.sampleRepo, ...args], process.cwd());
    expect(exitCode).toBe(expected);
  });

  test("rejects negative --top value", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli([fixtures.sampleRepo, "--top", "-5"], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors[0]).toContain("Invalid --top value: -5");
  });

  test("rejects non-numeric --top value", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli([fixtures.sampleRepo, "--top", "abc"], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors[0]).toContain("Invalid --top value: abc");
  });

  test("rejects unknown flag", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli([fixtures.sampleRepo, "--unknown-flag"], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors[0]).toContain("unknown option: --unknown-flag");
  });

  test("rejects zero --top value", async () => {
    const { logger, lines, errors } = createLogger();

    const exitCode = await runCli([fixtures.sampleRepo, "--top", "0"], process.cwd(), logger);

    expect(exitCode).toBe(2);
    expect(lines).toHaveLength(0);
    expect(errors[0]).toContain("Invalid --top value: 0");
  });
});

describe("runCli fix modes", () => {
  const timeoutWorkflow = `name: CI
on: [push, pull_request]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - run: npm run build
`;

  test("rejects --fix together with --diff", async () => {
    const { logger, errors } = createLogger();
    const exitCode = await runCli([".", "--fix", "--diff"], process.cwd(), logger);
    expect(exitCode).toBe(2);
    expect(errors[0]).toContain("cannot be used together");
  });

  test("--diff reports no fixable findings for timeout-only findings", async () => {
    const root = await tempDirs.create("apl-cli-fix-diff-");
    await writeRepositoryFiles(root, { ".github/workflows/ci.yml": timeoutWorkflow });

    const { exitCode, lines } = await memoizedRunCliCapture([".", "--diff"], root);
    expect(exitCode).toBe(1);
    expect(lines.join("\n")).toContain("No fixable findings.");
    expect(await readFile(path.join(root, ".github/workflows/ci.yml"), "utf8")).toBe(
      timeoutWorkflow,
    );
  });

  test("--fix writes the docker cache import and the finding disappears", async () => {
    const root = await tempDirs.create("apl-cli-fix-write-");
    await writeRepositoryFiles(root, {
      ".github/workflows/docker.yml": `name: docker
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - uses: docker/build-push-action@v6
        with:
          context: .
          cache-to: type=gha,scope=app
`,
    });

    await memoizedRunCliCapture([".", "--fix", "--findings-only", "--format", "json"], root);
    expect(await readFile(path.join(root, ".github/workflows/docker.yml"), "utf8")).toContain(
      "cache-from: type=gha,scope=app",
    );

    const after = await memoizedRunCliCapture([".", "--findings-only", "--format", "json"], root);
    const remaining = JSON.parse(after.lines.join("\n")) as { ruleId: string }[];
    expect(
      remaining.some((finding) => finding.ruleId === "docker-cache-export-without-import"),
    ).toBe(false);
  });

  test("--diff adds the matching docker cache import", async () => {
    const root = await tempDirs.create("apl-cli-fix-docker-");
    await writeRepositoryFiles(root, {
      ".github/workflows/docker.yml": `name: docker
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - uses: docker/build-push-action@v6
        with:
          context: .
          cache-to: type=gha,scope=app
`,
    });

    const { lines } = await memoizedRunCliCapture([".", "--diff"], root);
    expect(lines.join("\n")).toContain("+          cache-from: type=gha,scope=app");
  });

  test("does not auto-fix condition comparisons", async () => {
    const root = await tempDirs.create("apl-cli-fix-condition-");
    await writeRepositoryFiles(root, {
      ".github/workflows/ci.yml": `name: CI
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - id: filter
        run: echo "changed=true" >> "$GITHUB_OUTPUT"
      - if: steps.filter.outputs.changed == true
        run: npm test
`,
    });

    const { lines } = await memoizedRunCliCapture([".", "--diff"], root);
    expect(lines.join("\n")).toContain("No fixable findings.");
  });
});
