import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { assertRuleTestReport, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());
const rule = { id: "reusable-workflow-missing-concurrency", severity: "warning" as const };

test("all 64 protection/sibling-safety combinations match the finite path model", async () => {
  const group = { group: "checks", "cancel-in-progress": true };
  for (let mask = 0; mask < 64; mask++) {
    const rootProtected = Boolean(mask & 1);
    const callProtected = Boolean(mask & 2);
    const calleeProtected = Boolean(mask & 4);
    const firstProtected = Boolean(mask & 8);
    const secondProtected = Boolean(mask & 16);
    const unsafeSibling = Boolean(mask & 32);
    const root = await tempDirs.create("apl-concurrency-model-");
    const leaf = (protectedJob: boolean, unsafe: boolean) => ({
      "runs-on": "ubuntu-latest",
      ...(protectedJob ? { concurrency: group } : {}),
      steps: [{ run: unsafe ? "npm publish" : "npm run build" }],
    });
    await writeRepositoryFiles(root, {
      ".github/workflows/pr.yml": stringify({
        name: "Pull request checks",
        on: "pull_request",
        ...(rootProtected ? { concurrency: group } : {}),
        jobs: {
          client: {
            uses: "./.github/workflows/client.yml",
            ...(callProtected ? { concurrency: group } : {}),
          },
        },
      }),
      ".github/workflows/client.yml": stringify({
        on: "workflow_call",
        ...(calleeProtected ? { concurrency: group } : {}),
        jobs: {
          first: leaf(firstProtected, false),
          second: leaf(secondProtected, unsafeSibling),
        },
      }),
      "package.json": JSON.stringify({
        private: true,
        scripts: { build: "tsup src/index.ts" },
      }),
    });
    const report = await analyzeRepository({
      cwd: root,
      targetPath: ".",
      topCount: 100,
      workflowOnly: true,
      mode: "strict",
    });
    assertRuleTestReport(report, rule, "strict");
    expect(
      report.analysisWarnings.filter((warning) =>
        ["parser-error", "rule-error", "collector-error"].includes(warning.kind),
      ),
    ).toEqual([]);
    const expected =
      !rootProtected &&
      !callProtected &&
      !calleeProtected &&
      !unsafeSibling &&
      (!firstProtected || !secondProtected);
    expect(report.findings.filter((finding) => finding.ruleId === rule.id)).toHaveLength(
      Number(expected),
    );
  }
});
