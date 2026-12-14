import { afterEach, describe, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const options = { targetPath: ".", topCount: 100, mode: "strict" as const };

async function findings(ruleId: string, files: Record<string, string>) {
  const root = await tempDirs.create("apl-docker-regressions-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function githubWorkflow(run: string, extra: string[] = []) {
  return [
    "name: CI",
    "on: push",
    "jobs:",
    "  build:",
    "    runs-on: ubuntu-latest",
    ...extra,
    "    steps:",
    "      - uses: actions/checkout@v4",
    `      - run: ${run}`,
  ].join("\n");
}

const buildkitePipeline = (steps: string[]) =>
  [".buildkite/pipeline.yml", ["steps:", ...steps].join("\n")] as const;

describe("docker load/output detection", () => {
  test.each([
    ["--output type=docker,dest=/tmp/image.tar", 0],
    ["--output type=docker", 1],
    ["--load", 1],
  ])("docker buildx build %s", async (flags, expected) => {
    const [file, source] = buildkitePipeline([
      `  - command: docker buildx build ${flags} -t app:test .`,
    ]);
    const matches = await findings("docker-build-load-true-unnecessary", { [file]: source });
    expect(matches).toHaveLength(expected);
  });
});

describe("statically disabled docker builds", () => {
  const actionWorkflow = (ifLine: string, withLines: string[]) =>
    [
      "name: CI",
      "on: push",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      "      - uses: docker/build-push-action@v6",
      ...(ifLine ? [`        ${ifLine}`] : []),
      "        with:",
      "          context: .",
      ...withLines.map((line) => `          ${line}`),
    ].join("\n");

  test.each([
    ["step if: false", "if: false", ""],
    ["step if: 'false'", 'if: "false"', ""],
    ["job if: false", "", "    if: false"],
  ])("ignores cache-disabled on %s", async (_name, stepIf, jobIf) => {
    const matches = await findings("docker-build-cache-disabled-in-ci", {
      ".github/workflows/ci.yml": [
        "name: CI",
        "on: push",
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        ...(jobIf ? [jobIf] : []),
        "    steps:",
        `      - uses: docker/build-push-action@v6${stepIf ? `\n        ${stepIf}` : ""}`,
        "        with:",
        "          context: .",
        "          no-cache: true",
      ].join("\n"),
    });
    expect(matches).toHaveLength(0);
  });

  test.each([
    ["step if: false", "if: false"],
    ['step if: "false"', 'if: "false"'],
  ])("ignores load:true and missing cache on %s", async (_name, ifLine) => {
    const files = {
      ".github/workflows/ci.yml": actionWorkflow(ifLine, ["load: true"]),
    };
    expect(await findings("docker-build-load-true-unnecessary", files)).toHaveLength(0);
    expect(await findings("docker-build-without-layer-cache", files)).toHaveLength(0);
  });

  test("ignores a disabled job", async () => {
    const files = {
      ".github/workflows/ci.yml": actionWorkflow("", ["load: true"]).replace(
        "    runs-on: ubuntu-latest",
        "    runs-on: ubuntu-latest\n    if: false",
      ),
    };
    expect(await findings("docker-build-load-true-unnecessary", files)).toHaveLength(0);
    expect(await findings("docker-build-without-layer-cache", files)).toHaveLength(0);
  });
});

describe("Buildkite step identity", () => {
  test("does not join an unlabeled load with a later run in another step", async () => {
    const [file, source] = buildkitePipeline([
      "  - command: docker buildx build --load -t app:test .",
      "  - command: docker run app:test",
    ]);
    const matches = await findings("docker-build-load-true-unnecessary", { [file]: source });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain('Job "(unnamed)"');
  });

  test.each([
    [
      "unlabeled",
      [
        "  - command: docker buildx build -t one:test .",
        "  - command: docker buildx build -t two:test .",
      ],
    ],
    [
      "same label",
      [
        "  - label: build",
        "    command: docker buildx build -t one:test .",
        "  - label: build",
        "    command: docker buildx build -t two:test .",
      ],
    ],
  ])("counts independent %s steps separately", async (_name, steps) => {
    const [file, source] = buildkitePipeline(steps);
    const matches = await findings("docker-build-without-layer-cache", { [file]: source });
    expect(matches).toHaveLength(2);
  });
});

describe("legacy docker build detection", () => {
  test.each([
    ["docker build -t app:$GIT_SHA .", 1],
    ["sudo -n docker build -t app:test .", 1],
    ['echo "docker build"', 0],
    ["docker buildx build -t app:test .", 0],
  ])("%s", async (run, expected) => {
    const matches = await findings("prefer-buildx-build-over-docker-build", {
      ".github/workflows/ci.yml": githubWorkflow(run),
    });
    expect(matches).toHaveLength(expected);
  });
});
