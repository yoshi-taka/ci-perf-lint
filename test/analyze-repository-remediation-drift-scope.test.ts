import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

test("drift warning names the workflow even when the implied rule fires elsewhere", async () => {
  const cwd = await tempDirs.create("apl-drift-scope-");
  const workflow = (timeout?: number) =>
    stringify({
      name: "CI",
      on: "pull_request",
      jobs: {
        build: {
          "runs-on": "ubuntu-latest",
          ...(timeout === undefined ? {} : { "timeout-minutes": timeout }),
          steps: [{ run: "npm run build" }],
        },
      },
    });
  await writeRepositoryFiles(cwd, {
    ".github/workflows/timed.yml": workflow(10),
    ".github/workflows/untimed.yml": workflow(),
  });
  const report = await analyzeRepository({
    cwd,
    targetPath: ".",
    mode: "exploratory",
    topCount: 1000,
  });
  expect(
    report.findings.some(
      (finding) =>
        finding.ruleId === "missing-timeout-minutes" &&
        finding.location.path === ".github/workflows/untimed.yml",
    ),
  ).toBe(true);
  const warnings = report.analysisWarnings.filter(
    (warning) => warning.kind === "remediation-drift",
  );
  expect(warnings).toHaveLength(1);
  expect(warnings[0]?.message).toContain('In workflow ".github/workflows/timed.yml"');
  expect(warnings[0]?.message).toContain("missing-timeout-minutes produced no findings");
});
