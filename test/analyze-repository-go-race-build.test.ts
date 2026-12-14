import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "go-build-before-race-test";

async function findingsFor(build: string) {
  const root = await dirs.create("apl-go-race-build-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      "      - uses: actions/setup-go@v5",
      `      - run: ${build}`,
      "      - run: go test -race ./...",
      "",
    ].join("\n"),
    "go.mod": "module example.com/app\n\ngo 1.23\n",
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test("a race-enabled go build is not a non-race build", async () => {
  expect(await findingsFor("go build -race ./...")).toEqual([]);
});

test("a plain broad go build still precedes the race test", async () => {
  expect(await findingsFor("go build ./...")).toHaveLength(1);
});

test("other instrumentation still counts as a non-race build", async () => {
  expect(await findingsFor("go build -msan ./...")).toHaveLength(1);
});
