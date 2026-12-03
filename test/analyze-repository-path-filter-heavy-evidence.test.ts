import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

test.each([
  ["shfmt", "build", "shfmt -d .", false],
  ["Check formatting", "test", "gofmt -l .", false],
  ["CI", "lint", "echo ok", true],
  ["IAM integration", "iam-matrix-test", "make test-iam", true],
  ["MinIO advanced tests", "replication-test", "make test-replication", true],
  ["CI", "build", "./scripts/check.sh", true],
  ["CI", "build", "shfmt -d . && make test-iam", true],
  ["CI", "build", "go build -v -o ns ./cmd/ns\n./ns fmt --all --check", false],
  [
    "Check License Headers",
    "test",
    "go build -v -o nsdev ./cmd/nsdev\n./nsdev debug update-license --check",
    false,
  ],
  ["Check formatting", "build", "npm run build", true],
  ["Checks", "verify", "cargo test", true],
] as const)(
  "path filters share the heavy gate with lightweight exclusions: %s / %s / %s",
  async (name, job, run, expected) => {
    const cwd = await tempDirs.create("apl-path-filter-evidence-");
    await writeRepositoryFiles(cwd, {
      ".github/workflows/check.yml": stringify({
        name,
        on: "pull_request",
        jobs: {
          [job]: { "runs-on": "ubuntu-latest", steps: [{ uses: "actions/checkout@v4" }, { run }] },
        },
      }),
    });
    const report = await analyzeRepository({
      cwd,
      targetPath: ".",
      mode: "exploratory",
      topCount: 1000,
    });
    for (const ruleId of [
      "missing-paths-filter",
      "missing-path-ignore-for-non-code",
      "missing-concurrency",
    ]) {
      const findings = report.findings.filter((finding) => finding.ruleId === ruleId);
      expect(findings).toHaveLength(expected ? 1 : 0);
      if (expected) {
        expect(findings[0]?.confidence).toBe("high");
      }
    }
  },
);
