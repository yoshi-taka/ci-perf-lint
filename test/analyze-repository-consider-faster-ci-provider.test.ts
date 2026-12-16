import { afterEach, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import type { Diagnostic } from "../src/types.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import {
  matchRunnerProvider,
  matchesRunnerProvider,
} from "../src/rules/shared/runner-provider-registry.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const ruleId = "consider-faster-ci-provider";
const recommendation =
  "Consider alternative CI providers for better performance and cost efficiency. Compare runner performance and pricing at https://runnersbench.com/.";

async function scan(files: Record<string, string>): Promise<Diagnostic[]> {
  const cwd = await tempDirs.create("apl-faster-ci-provider-");
  await writeRepositoryFiles(cwd, files);
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    { id: ruleId, severity: "warning" },
  );
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function workflow(runsOn: unknown, extra: Record<string, unknown> = {}): string {
  return stringify({
    name: "CI",
    on: "push",
    jobs: {
      build: {
        "runs-on": runsOn,
        ...extra,
        steps: [{ run: "echo build" }],
      },
    },
  });
}

function filesFor(runsOn: unknown, extra: Record<string, unknown> = {}): Record<string, string> {
  return { ".github/workflows/ci.yml": workflow(runsOn, extra) };
}

test.each([
  "ubuntu-latest",
  "ubuntu-24.04",
  "ubuntu-22.04",
  "ubuntu-24.04-arm",
  "ubuntu-slim",
  "windows-2025",
  "windows-2025-vs2026",
  "windows-11-arm",
  "windows-11-vs2026-arm",
  "macos-15",
  "macos-26-intel",
  "xcode-27",
])("excludes standard GitHub-hosted runner %s", async (runsOn) => {
  expect(await scan(filesFor(runsOn))).toHaveLength(0);
});

test.each([
  "macos-15-xlarge",
  "macos-15-large",
  "macos-13-xlarge",
  "ubuntu-24.04-8core",
  "ubuntu-latest-16core",
  "windows-2022-32-cores",
  "ubuntu-22.04-4-core",
  "ubuntu-22.04-4core-spin",
])("estimates larger runner %s", async (runsOn) => {
  const findings = await scan(filesFor(runsOn));
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("estimated as GitHub larger runners");
  expect(findings[0]?.message).not.toContain("is a larger runner");
});

test.each([
  "avrea-ubuntu-latest-2-vcpu",
  "blacksmith-4vcpu-ubuntu-2404",
  "depot-ubuntu-24.04",
  "nscloud-ubuntu-24.04-amd64-4x8",
  "namespace-profile-default",
  "codebuild-my-project-${{ github.run_id }}",
  "runs-on=${{ github.run_id }}",
  "runs-on/fleet=linux-small",
  "warp-ubuntu-2404-x64-4x",
  "ubicloud-standard-4",
  "tuist-linux-large",
  "buildkite-linux-amd64-4x16",
  "bitrise-runner-linux-x64",
  "beam-4vcpu-ubuntu-2404",
  "boat",
  "boat-small",
  "boat-large",
  "boat-xlarge",
  "boat-large/debug",
])("excludes identified external provider runner %p", async (runsOn) => {
  expect(await scan(filesFor(runsOn))).toHaveLength(0);
});

test.each(["self-hosted", ["self-hosted", "linux", "x64"]])(
  "excludes self-hosted runner %p",
  async (runsOn) => {
    expect(await scan(filesFor(runsOn))).toHaveLength(0);
  },
);

test("flags unknown runners without asserting they are larger", async () => {
  const findings = await scan(filesFor("my-custom-runner"));
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("may be larger runners");
  expect(findings[0]?.message).not.toContain("estimated as GitHub larger runners");
});

test("holds unresolved expressions with no identifiable fixed part", async () => {
  expect(await scan(filesFor("${{ inputs.runner }}"))).toHaveLength(0);
  expect(await scan(filesFor("my-runner-${{ matrix.size }}"))).toHaveLength(0);
});

test("identifies providers from a fixed prefix even with expressions", async () => {
  expect(await scan(filesFor("blacksmith-${{ matrix.size }}"))).toHaveLength(0);
  expect(
    await scan(filesFor("codebuild-myProject-${{ github.run_id }}-${{ github.run_attempt }}")),
  ).toHaveLength(0);
});

test("estimates larger runners from a fixed suffix", async () => {
  const findings = await scan(filesFor("macos-${{ matrix.version }}-xlarge"));
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("estimated as GitHub larger runners");
});

test("expands resolvable matrix values", async () => {
  const matrix = (values: string[]) => ({ strategy: { matrix: { os: values } } });
  expect(
    await scan(filesFor("${{ matrix.os }}", matrix(["ubuntu-latest", "macos-15"]))),
  ).toHaveLength(0);
  expect(
    await scan(filesFor("${{ matrix.os }}", matrix(["ubuntu-latest", "macos-15-xlarge"]))),
  ).toHaveLength(1);
  expect(await scan(filesFor("${{ matrix.os }}"))).toHaveLength(0);
});

test("handles array and runner-group forms", async () => {
  expect(await scan(filesFor(["ubuntu-latest", "macos-15-xlarge"]))).toHaveLength(1);
  expect(await scan(filesFor(["macos-15-xlarge", "self-hosted"]))).toHaveLength(0);
  expect(await scan(filesFor({ group: "my-group", labels: ["macos-15-xlarge"] }))).toHaveLength(1);
  expect(await scan(filesFor({ group: "my-group", labels: ["ubuntu-latest"] }))).toHaveLength(0);
  expect(await scan(filesFor({ group: "my-group" }))).toHaveLength(0);
});

test.each([
  "my-blacksmith-runner",
  "not-codebuild-runner",
  "boat-runner",
  "boat-xxl",
  "jogger-runner",
  "warp-drive-runner",
])("does not misidentify custom runner %s as a provider", async (runsOn) => {
  const findings = await scan(filesFor(runsOn));
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("may be larger runners");
});

test("flags CircleCI jobs but not Buildkite or GitLab CI", async () => {
  const circleci = await scan({
    ".circleci/config.yml": `version: 2.1
jobs:
  test:
    docker:
      - image: cimg/node:24.16
    resource_class: large
    steps:
      - checkout
      - run: npm test
  lint:
    docker:
      - image: cimg/node:24.16
    steps:
      - checkout
      - run: npm run lint
workflows:
  ci:
    jobs:
      - test
      - lint
`,
  });
  expect(circleci).toHaveLength(2);
  expect(circleci[0]?.message).toContain("CircleCI job");
  expect(circleci[0]?.message).toContain(recommendation);

  expect(
    await scan({
      ".buildkite/pipeline.yml": `steps:
  - label: test
    command: echo test
`,
    }),
  ).toHaveLength(0);

  expect(
    await scan({
      ".gitlab-ci.yml": `test:
  script:
    - echo test
`,
    }),
  ).toHaveLength(0);
});

test.each([
  [".avrea/workflows/ci.yml", "macos-15-xlarge"],
  [".depot/workflows/ci.yml", "macos-15-xlarge"],
])("excludes vendor-owned workflow %s", async (workflowPath, runsOn) => {
  expect(await scan({ [workflowPath]: workflow(runsOn) })).toHaveLength(0);
});

test.each([
  "useblacksmith/cache@v1",
  "depot/build-push-action@v5",
  "namespacelabs/nscloud-cache-action@v1",
  "namespace-actions/upload-artifact@v1",
  "runs-on/action@v2",
  "buildkite/trigger-pipeline-action@v2",
  "bitrise-io/action@v1",
  "tuist/tuist-action@v1",
  "WarpBuilds/action-debugger@v1",
])("excludes jobs that use vendor action %s", async (uses) => {
  const findings = await scan({
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      jobs: { build: { "runs-on": "macos-15-xlarge", steps: [{ uses }] } },
    }),
  });
  expect(findings).toHaveLength(0);
});

test("keeps CircleCI actions as a comparison target", async () => {
  const findings = await scan({
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      jobs: {
        build: {
          "runs-on": "ubuntu-latest",
          steps: [{ uses: "CircleCI-Public/trigger-circleci-pipeline-action@v1" }],
        },
      },
    }),
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("CircleCI runner labels");
});

test("does not treat a lookalike action as a vendor", async () => {
  const findings = await scan({
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      jobs: {
        build: {
          "runs-on": "macos-15-xlarge",
          steps: [{ uses: "my-useblacksmith/cache@v1" }],
        },
      },
    }),
  });
  expect(findings).toHaveLength(1);
});

test("keeps vendor evidence scoped to the job that uses it", async () => {
  const findings = await scan({
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      jobs: {
        vendor: {
          "runs-on": "macos-15-xlarge",
          steps: [{ uses: "useblacksmith/cache@v1" }],
        },
        larger: { "runs-on": "macos-15-xlarge", steps: [{ run: "echo build" }] },
      },
    }),
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain('Job "larger"');
  expect(findings[0]?.message).not.toContain('Job "vendor"');
});

test("classifies a mixed workflow job by job", async () => {
  const findings = await scan({
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: ["push", "pull_request"],
      jobs: {
        lint: { "runs-on": "ubuntu-latest", steps: [{ run: "echo lint" }] },
        test: { "runs-on": "macos-15-xlarge", steps: [{ run: "echo test" }] },
        vendor: {
          "runs-on": "blacksmith-4vcpu-ubuntu-2404",
          steps: [{ run: "echo vendor" }],
        },
        selfHosted: {
          "runs-on": ["self-hosted", "linux", "x64"],
          steps: [{ run: "echo self" }],
        },
        dynamic: { "runs-on": "${{ inputs.runner }}", steps: [{ run: "echo dynamic" }] },
        unknown: { "runs-on": "my-runner", steps: [{ run: "echo unknown" }] },
      },
    }),
  });
  expect(findings).toHaveLength(2);
  const messages = findings.map((finding) => finding.message).join("\n");
  expect(messages).toContain('Job "test"');
  expect(messages).toContain('Job "unknown"');
  expect(messages).not.toContain('Job "lint"');
  expect(messages).not.toContain('Job "vendor"');
  expect(messages).not.toContain('Job "selfHosted"');
  expect(messages).not.toContain('Job "dynamic"');
});

test("evaluates each workflow independently when vendors are mixed", async () => {
  const findings = await scan({
    ".github/workflows/ci.yml": workflow("ubuntu-latest"),
    ".circleci/config.yml": `version: 2.1
jobs:
  test:
    docker:
      - image: cimg/node:24.16
    steps:
      - checkout
      - run: npm test
workflows:
  ci:
    jobs:
      - test
`,
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("CircleCI job");
});

/**
 * Official runner labels for every registered vendor, including RunnersBench
 * providers that are not GitHub-hosted. A missing entry is a false negative;
 * a label matching another vendor is a false positive.
 */
const officialRunnerLabels: [label: string, providerId: string][] = [
  ["archil-ubuntu-24.04-4cpu", "archil"],
  ["avrea-ubuntu-24.04-4-vcpu", "avrea"],
  ["codebuild-myProject-${{ github.run_id }}-${{ github.run_attempt }}", "aws-codebuild"],
  ["bitrise-runner-linux-x64", "bitrise"],
  ["beam-4vcpu-ubuntu-2404", "beam"],
  ["blacksmith-4vcpu-ubuntu-2404", "blacksmith"],
  ["boat", "boat"],
  ["boat-xlarge", "boat"],
  ["buildkite-linux-amd64-4x16", "buildkite"],
  ["celesto-large", "celesto"],
  ["checklane-4vcpu-ubuntu-2404", "checklane"],
  ["circleci-linux-x86-large", "circleci"],
  ["depot-ubuntu-24.04-4", "depot"],
  ["flamewill-4vcpu-16gb-ubuntu-2404", "flamewill"],
  ["groundbox-4vcpu", "groundbox"],
  ["heaven-4vcpu-ubuntu-2404", "heaven"],
  ["homemade-small", "homemade"],
  ["instabox-medium", "instabox"],
  ["jog", "jog"],
  ["jog-max-4vcpu", "jog"],
  ["${{ github.event_name == 'push' && 'jog-4vcpu' || 'ubuntu-latest' }}", "jog"],
  ["latchkey-medium", "latchkey"],
  ["luxor-ubuntu-medium-4c-8g", "luxor"],
  ["monkci-ubuntu-24.04-4", "monk-ci"],
  ["nscloud-ubuntu-24.04-amd64-4x8", "namespace"],
  ["namespace-profile-default", "namespace"],
  ["runcloud-standard-4", "run-cloud"],
  ["runloft-ubuntu-24.04-4cpu", "runloft"],
  ["runs-on=${{ github.run_id }}", "runs-on"],
  ["starsling-ubuntu-24.04", "starsling"],
  ["tuist-linux-large", "tuist"],
  ["ubicloud-standard-4", "ubicloud"],
  ["warp-ubuntu-2404-x64-4x", "warpbuild"],
  ["puzl-ubuntu-24.04", "runjob"],
];

const registeredIds = [...new Set(officialRunnerLabels.map(([, id]) => id))];

test.each(officialRunnerLabels)(
  "identifies official label %s as %s without cross-matching",
  (label, providerId) => {
    expect(matchRunnerProvider([label])?.id).toBe(providerId);
    for (const id of registeredIds) {
      expect(matchesRunnerProvider(label, id)).toBe(id === providerId);
    }
  },
);

test("ignores comparison operands when reading expression literals", () => {
  const label = "${{ matrix.target == 'blacksmith-test' && 'macos-15-xlarge' || 'ubuntu-latest' }}";
  expect(matchRunnerProvider([label])).toBeUndefined();
});

test("estimates a larger runner from result-position expression literals", async () => {
  const findings = await scan(
    filesFor("${{ matrix.target == 'blacksmith-test' && 'macos-15-xlarge' || 'ubuntu-latest' }}"),
  );
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("estimated as GitHub larger runners");
});

test("does not identify Jog from unrelated expression literals", () => {
  for (const label of [
    "${{ contains(github.event.pull_request.labels.*.name, 'jogging') && 'ubuntu-latest' || 'ubuntu-24.04' }}",
    "${{ github.repository == 'acme/jog' && 'ubuntu-latest' || 'ubuntu-24.04' }}",
  ]) {
    expect(matchRunnerProvider([label])).toBeUndefined();
  }
});

test("no findings on this repository's real workflows", async () => {
  const workflowsDir = path.join(import.meta.dir, "..", ".github", "workflows");
  const names = (await readdir(workflowsDir)).filter((name) => /\.ya?ml$/.test(name));
  expect(names.length).toBeGreaterThan(0);
  const files: Record<string, string> = {};
  for (const name of names) {
    files[`.github/workflows/${name}`] = await readFile(path.join(workflowsDir, name), "utf8");
  }
  expect(await scan(files)).toEqual([]);
});

/**
 * Real `runs-on` values found in public workflows (Sourcegraph, 2026-12-06).
 * Each case records the source so a change in classification can be traced
 * back to the workflow that motivated it.
 */
const realWorldSamples: [source: string, runsOn: string, expected: "target" | "excluded"][] = [
  ["google/filament (macos-15-xlarge)", "macos-15-xlarge", "target"],
  ["awslabs/aws-c-http .github/workflows/ci.yml", "macos-15-large", "target"],
  ["gradio-app/gradio .github/workflows/test-functional.yml", "ubuntu-20.04-16core", "target"],
  ["spinframework/spin .github/workflows/build.yml", "ubuntu-22.04-4core-spin", "target"],
  [
    "NativeScript/NativeScript .github/workflows/apps_automated_ios.yml",
    "warp-macos-15-arm64-6x",
    "excluded",
  ],
  ["restatedev/restate .github/workflows/ci.yml", "warp-ubuntu-latest-x64-4x", "excluded"],
  ["openobserve/openobserve .github/workflows/cargo-deny.yml", "ubicloud-standard-8", "excluded"],
  ["tuist/tuist .github/workflows/app.yml", "tuist-macos", "excluded"],
  [
    "cbl-dart/cbl-dart .github/workflows/ci.yaml",
    "runs-on=${{ github.run_id }}/runner=ubuntu22-2cpu/env=production",
    "excluded",
  ],
  [
    "highlight/highlight .github/workflows/deploy.yml",
    "codebuild-highlight-github-actions-runner-${{ github.run_id }}-${{ github.run_attempt }}-arm-3.0-large",
    "excluded",
  ],
];

test.each(realWorldSamples)("real workflow %s", async (_source, runsOn, expected) => {
  const findings = await scan(filesFor(runsOn));
  expect(findings).toHaveLength(expected === "target" ? 1 : 0);
});
