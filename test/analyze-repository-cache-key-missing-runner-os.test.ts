import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import {
  createTempDirTracker,
  getWorkflowFocusedFixtureReport,
  writeRepositoryFiles,
} from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const options = { targetPath: ".", topCount: 100, mode: "strict" as const };
const ruleId = "cache-key-missing-runner-os";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-runner-os-cache-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify(workflow),
  });
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function multiOsWorkflow(
  steps: Record<string, unknown>[],
  matrix: Record<string, unknown> = {
    os: ["ubuntu-latest", "macos-latest"],
  },
) {
  return {
    name: "CI",
    on: { push: null, pull_request: null },
    jobs: {
      test: {
        "runs-on": "${{ matrix.os }}",
        strategy: { matrix },
        steps: [{ uses: "actions/checkout@v4" }, ...steps],
      },
    },
  };
}

function cacheStep(withValues: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return { uses: "actions/cache@v4", ...extra, with: withValues };
}

describe(ruleId, () => {
  test("fixture baseline fires once and the OS-aware fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.cacheKeyMissingRunnerOsLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(fixtures.cacheKeyMissingRunnerOsOk, options);
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test("flags a dependency cache shared by multiple OS runners", async () => {
    const matches = await findings(
      multiOsWorkflow([
        cacheStep({
          path: "~/.cache/pip",
          key: "pip-${{ hashFiles('requirements.txt') }}",
        }),
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain('Job "test"');
    expect(matches[0]?.message).toContain("macos, ubuntu");
  });

  test("does not flag an OS removed by a matrix exclude entry", async () => {
    const matches = await findings(
      multiOsWorkflow(
        [cacheStep({ path: "~/.npm", key: "npm-${{ hashFiles('package-lock.json') }}" })],
        {
          os: ["ubuntu-latest", "windows-latest"],
          exclude: [{ os: "windows-latest" }],
        },
      ),
    );
    expect(matches).toHaveLength(0);
  });

  test("still flags an OS that survives a partial exclude", async () => {
    const matches = await findings(
      multiOsWorkflow(
        [cacheStep({ path: "~/.npm", key: "npm-${{ hashFiles('package-lock.json') }}" })],
        {
          os: ["ubuntu-latest", "windows-latest"],
          node: [18, 20],
          exclude: [{ os: "windows-latest", node: 18 }],
        },
      ),
    );
    expect(matches).toHaveLength(1);
  });

  test("accepts case variants of runner.os", async () => {
    // Context property lookup is case-insensitive in the Actions runner.
    for (const key of [
      "${{ runner.OS }}-npm-${{ hashFiles('package-lock.json') }}",
      "${{ Runner.os }}-npm-${{ hashFiles('package-lock.json') }}",
    ]) {
      expect(
        await findings(multiOsWorkflow([cacheStep({ path: "node_modules", key })])),
      ).toHaveLength(0);
    }
  });

  test.each([
    {
      name: "an OS-aware key",
      runsOn: "${{ matrix.os }}",
      matrix: { os: ["ubuntu-latest", "macos-latest"] },
      step: cacheStep({
        path: "~/.npm",
        key: "${{ runner.os }}-npm-${{ hashFiles('package-lock.json') }}",
      }),
    },
    {
      name: "a matrix axis that also selects the runner",
      runsOn: "${{ matrix.platform }}",
      matrix: { platform: ["ubuntu-latest", "windows-latest"] },
      step: cacheStep({
        path: "~/.npm",
        key: "${{ matrix.platform }}-npm-${{ hashFiles('package-lock.json') }}",
      }),
    },
    {
      name: "an intentional cross-OS archive",
      runsOn: "${{ matrix.os }}",
      matrix: { os: ["ubuntu-latest", "macos-latest"] },
      step: cacheStep({
        path: "~/.npm",
        key: "npm-${{ hashFiles('package-lock.json') }}",
        enableCrossOsArchive: true,
      }),
    },
    {
      name: "a step gated to one OS",
      runsOn: "${{ matrix.os }}",
      matrix: { os: ["ubuntu-latest", "macos-latest"] },
      step: cacheStep(
        { path: "~/.npm", key: "npm-${{ hashFiles('package-lock.json') }}" },
        { if: "matrix.os == 'ubuntu-latest'" },
      ),
    },
  ])("does not flag $name", async ({ runsOn, matrix, step }) => {
    expect(
      await findings({
        name: "CI",
        on: { push: null, pull_request: null },
        jobs: {
          test: {
            "runs-on": runsOn,
            strategy: { matrix },
            steps: [{ uses: "actions/checkout@v4" }, step],
          },
        },
      }),
    ).toHaveLength(0);
  });

  test("expands a case-variant Matrix context in runs-on", async () => {
    const matches = await findings({
      name: "CI",
      on: { push: null, pull_request: null },
      jobs: {
        test: {
          "runs-on": "${{ Matrix.OS }}",
          strategy: { matrix: { os: ["ubuntu-latest", "macos-latest"] } },
          steps: [
            { uses: "actions/checkout@v4" },
            cacheStep({ path: "~/.npm", key: "npm-${{ hashFiles('package-lock.json') }}" }),
          ],
        },
      },
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("macos, ubuntu");
  });

  test("accepts case variants of the Matrix context", async () => {
    expect(
      await findings(
        multiOsWorkflow([
          cacheStep({
            path: "~/.npm",
            key: "${{ Matrix.OS }}-npm-${{ hashFiles('package-lock.json') }}",
          }),
        ]),
      ),
    ).toHaveLength(0);
  });

  test("accepts case variants of the Steps and Outputs contexts", async () => {
    expect(
      await findings(
        multiOsWorkflow([
          {
            id: "cache",
            uses: "actions/cache/restore@v4",
            with: {
              path: "~/.npm",
              key: "${{ runner.os }}-npm-${{ hashFiles('package-lock.json') }}",
            },
          },
          {
            uses: "actions/cache/save@v4",
            with: { path: "~/.npm", key: "${{ Steps.Cache.Outputs.Cache-Primary-Key }}" },
          },
        ]),
      ),
    ).toHaveLength(0);
  });

  test("does not re-flag a save step that reuses an OS-aware restore key", async () => {
    const matches = await findings(
      multiOsWorkflow([
        {
          id: "cache",
          uses: "actions/cache/restore@v4",
          with: {
            path: "~/.npm",
            key: "${{ runner.os }}-npm-${{ hashFiles('package-lock.json') }}",
          },
        },
        {
          uses: "actions/cache/save@v4",
          with: { path: "~/.npm", key: "${{ steps.cache.outputs.cache-primary-key }}" },
        },
      ]),
    );
    expect(matches).toHaveLength(0);
  });

  test("flags a save step whose restore key lacks the OS", async () => {
    const matches = await findings(
      multiOsWorkflow([
        {
          id: "cache",
          uses: "actions/cache/restore@v4",
          with: { path: "~/.npm", key: "npm-${{ hashFiles('package-lock.json') }}" },
        },
        {
          uses: "actions/cache/save@v4",
          with: { path: "~/.npm", key: "${{ steps.cache.outputs.cache-primary-key }}" },
        },
      ]),
    );
    expect(matches).toHaveLength(1);
  });

  test("abstains when the key comes from an opaque step output", async () => {
    const matches = await findings(
      multiOsWorkflow([
        { id: "compute", run: "echo key=value >> $GITHUB_OUTPUT" },
        {
          uses: "actions/cache/save@v4",
          with: { path: "~/.npm", key: "${{ steps.compute.outputs.key }}" },
        },
      ]),
    );
    expect(matches).toHaveLength(0);
  });

  test("does not flag a workflow with cache-mode none", async () => {
    expect(
      await findings({
        ...multiOsWorkflow([
          cacheStep({ path: "~/.npm", key: "npm-${{ hashFiles('package-lock.json') }}" }),
        ]),
        "cache-mode": "none",
      }),
    ).toHaveLength(0);
  });

  test("does not flag a matrix that only varies non-OS axes", async () => {
    expect(
      await findings({
        name: "CI",
        on: { push: null },
        jobs: {
          test: {
            "runs-on": "ubuntu-latest",
            strategy: { matrix: { node: [20, 22] } },
            steps: [
              { uses: "actions/checkout@v4" },
              cacheStep({
                path: "~/.npm",
                key: "npm-${{ matrix.node }}-${{ hashFiles('package-lock.json') }}",
              }),
            ],
          },
        },
      }),
    ).toHaveLength(0);
  });

  test("emits one diagnostic per job even with multiple offending cache steps", async () => {
    const matches = await findings(
      multiOsWorkflow([
        cacheStep({ path: "~/.npm", key: "npm-${{ hashFiles('package-lock.json') }}" }),
        cacheStep({ path: "~/.cache/pip", key: "pip-${{ hashFiles('requirements.txt') }}" }),
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("~/.npm");
    expect(matches[0]?.message).toContain("~/.cache/pip");
  });
});
