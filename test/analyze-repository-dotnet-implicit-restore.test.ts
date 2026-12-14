import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "missing-dependency-cache";

async function findingsFor(command: string) {
  const root = await dirs.create("apl-dotnet-implicit-restore-");
  await writeRepositoryFiles(root, {
    "app.csproj": '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      "      - uses: actions/setup-dotnet@v4",
      `      - run: ${command}`,
      "",
    ].join("\n"),
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "exploratory",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test.each(["dotnet build", "dotnet test", "dotnet restore"])(
  "%s counts as a NuGet restore",
  async (command) => {
    expect(await findingsFor(command)).toHaveLength(1);
  },
);

test.each(["dotnet build --no-restore", "dotnet test --no-restore"])(
  "%s does not count as a NuGet restore",
  async (command) => {
    expect(await findingsFor(command)).toEqual([]);
  },
);
