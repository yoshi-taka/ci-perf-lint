import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "maven-parallel-not-enabled";

async function findingsFor(command: string) {
  const root = await dirs.create("apl-maven-export-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": [
      "name: ci",
      "on: push",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      `      - run: ${JSON.stringify(command)}`,
      "",
    ].join("\n"),
    "pom.xml": "<project><modules><module>a</module></modules></project>",
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test.each(["export JAVA_HOME=/opt/jdk && mvn verify", "export MAVEN_OPTS=-Xmx2g && mvn verify"])(
  "export before Maven no longer discards the Maven command: %s",
  async (command) => {
    expect(await findingsFor(command)).toHaveLength(1);
  },
);

test("exported MAVEN_ARGS applies to the following Maven command", async () => {
  expect(await findingsFor("export MAVEN_ARGS=-T1 && mvn verify")).toEqual([]);
});

test("plain mvn verify behavior is unchanged", async () => {
  expect(await findingsFor("mvn verify")).toHaveLength(1);
});
