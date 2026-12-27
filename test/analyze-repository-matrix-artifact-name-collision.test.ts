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
const ruleId = "matrix-artifact-name-collision";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-matrix-artifact-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify(workflow),
  });
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function matrixJob(
  matrix: Record<string, unknown>,
  steps: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
) {
  return {
    name: "CI",
    on: { push: null, pull_request: null },
    jobs: {
      test: { "runs-on": "ubuntu-latest", strategy: { matrix }, ...extra, steps },
    },
  };
}

const upload = (withValues: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  uses: "actions/upload-artifact@v4",
  ...extra,
  with: withValues,
});

describe(ruleId, () => {
  test("fixture baseline fires once and the collision-free fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.matrixArtifactNameCollisionLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(
      fixtures.matrixArtifactNameCollisionOk,
      options,
    );
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test("flags a static artifact name in a multi-leg matrix", async () => {
    const matches = await findings(
      matrixJob({ os: ["ubuntu-latest", "windows-latest"] }, [
        upload({ name: "coverage", path: "coverage/" }),
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain('"coverage"');
  });

  test("accepts a case-variant Matrix gate", async () => {
    expect(
      await findings(
        matrixJob({ os: ["ubuntu-latest", "windows-latest"] }, [
          upload({ name: "coverage", path: "coverage/" }, { if: "Matrix.os == 'ubuntu-latest'" }),
        ]),
      ),
    ).toHaveLength(0);
  });

  test("does not treat a partial axis gate as a single-leg gate", async () => {
    const matches = await findings(
      matrixJob({ os: ["ubuntu-latest", "windows-latest"], node: [18, 20] }, [
        upload({ name: "coverage", path: "coverage/" }, { if: "matrix.os == 'ubuntu-latest'" }),
      ]),
    );
    expect(matches).toHaveLength(1);
  });

  test("accepts an axis gate when include only augments existing legs", async () => {
    expect(
      await findings(
        matrixJob({ os: ["ubuntu-latest", "windows-latest"], include: [{ node: 20 }] }, [
          upload({ name: "coverage", path: "coverage/" }, { if: "matrix.os == 'ubuntu-latest'" }),
        ]),
      ),
    ).toHaveLength(0);
  });

  test("accepts a gate that pins every axis", async () => {
    expect(
      await findings(
        matrixJob({ os: ["ubuntu-latest", "windows-latest"], node: [18, 20] }, [
          upload(
            { name: "coverage", path: "coverage/" },
            { if: "matrix.os == 'ubuntu-latest' && matrix.node == 18" },
          ),
        ]),
      ),
    ).toHaveLength(0);
  });

  test("does not accept a bare matrix gate it cannot evaluate", async () => {
    expect(
      await findings(
        matrixJob({ os: ["ubuntu-latest", "windows-latest"], node: [18, 20] }, [
          upload({ name: "coverage", path: "coverage/" }, { if: "matrix.os" }),
        ]),
      ),
    ).toHaveLength(1);
  });

  test("ignores a statically disabled upload step", async () => {
    expect(
      await findings(
        matrixJob({ os: ["ubuntu-latest", "windows-latest"] }, [
          upload({ name: "coverage", path: "coverage/" }, { if: "false" }),
        ]),
      ),
    ).toHaveLength(0);
  });

  test("flags the default artifact name", async () => {
    const matches = await findings(
      matrixJob({ os: ["ubuntu-latest", "windows-latest"] }, [upload({ path: "logs/" })]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain('"artifact"');
  });

  test("flags a dynamic matrix with a static name", async () => {
    const matches = await findings(
      matrixJob({ $: "${{ fromJSON(needs.plan.outputs.matrix) }}" }, [
        upload({ name: "coverage", path: "coverage/" }),
      ]),
    );
    expect(matches).toHaveLength(1);
  });

  test.each([
    [
      "a matrix value in the name",
      { os: ["ubuntu-latest", "windows-latest"] },
      upload({ name: "coverage-${{ matrix.os }}", path: "coverage/" }),
    ],
    [
      "a step gated by a matrix value",
      { os: ["ubuntu-latest", "windows-latest"] },
      upload({ name: "coverage", path: "coverage/" }, { if: "matrix.os == 'ubuntu-latest'" }),
    ],
    ["a single-leg matrix", { node: [20] }, upload({ name: "coverage", path: "coverage/" })],
  ])("does not flag %s", async (_name, matrix, step) => {
    expect(await findings(matrixJob(matrix, [step]))).toHaveLength(0);
  });

  test("emits one diagnostic per job with multiple uploads", async () => {
    const matches = await findings(
      matrixJob({ os: ["ubuntu-latest", "windows-latest"] }, [
        upload({ name: "coverage", path: "coverage/" }),
        upload({ name: "logs", path: "logs/" }),
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain("coverage");
    expect(matches[0]?.message).toContain("logs");
  });
});
