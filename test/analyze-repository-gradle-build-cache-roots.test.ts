import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "missing-gradle-build-cache";

async function findingsFor(files: Record<string, string>) {
  const root = await dirs.create("apl-gradle-cache-root-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function workflow(command: string): string {
  return [
    "name: ci",
    "on: push",
    "jobs:",
    "  build:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    `      - run: ${command}`,
    "",
  ].join("\n");
}

test("nested build cache settings satisfy a -p java build", async () => {
  const findings = await findingsFor({
    ".github/workflows/ci.yml": workflow("gradle -p java build"),
    "java/settings.gradle": "buildCache { local { directory = 'cache' } }\n",
    "java/build.gradle": 'plugins { id("java") }\n',
  });
  expect(findings).toEqual([]);
});

test("root gradle.properties does not cover a nested build", async () => {
  const findings = await findingsFor({
    ".github/workflows/ci.yml": workflow("gradle -p java build"),
    "gradle.properties": "org.gradle.caching=true\n",
    "java/build.gradle": 'plugins { id("java") }\n',
  });
  expect(findings).toHaveLength(1);
});

test("root build cache settings satisfy a root build", async () => {
  const findings = await findingsFor({
    ".github/workflows/ci.yml": workflow("gradle build"),
    "settings.gradle": "buildCache { local { directory = 'cache' } }\n",
    "build.gradle": 'plugins { id("java") }\n',
  });
  expect(findings).toEqual([]);
});

test("repository diagnostics do not let root settings hide a nested script build", async () => {
  const findings = await findingsFor({
    ".github/workflows/ci.yml": workflow("bash scripts/ci.sh"),
    "scripts/ci.sh": "gradle -p java build\n",
    "settings.gradle": "buildCache { local { directory = 'cache' } }\n",
    "build.gradle": 'plugins { id("java") }\n',
    "java/settings.gradle": 'rootProject.name = "java"\n',
    "java/build.gradle": 'plugins { id("java") }\n',
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.scope).toBe("repository");
  expect(findings[0]?.location.path).toBe("java/gradle.properties");
});
