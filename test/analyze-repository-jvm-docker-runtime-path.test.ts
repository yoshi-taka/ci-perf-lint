import { afterEach, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

const ruleId = "jvm-production-image-uses-jdk-runtime";

async function createRepo(prefix: string, dockerfilePath: string, text: string) {
  const root = await dirs.create(prefix);
  const workflowDir = path.join(root, ".github", "workflows");
  await mkdir(workflowDir, { recursive: true });
  await writeFile(
    path.join(workflowDir, "docker.yml"),
    [
      "name: docker",
      "on: push",
      "jobs:",
      "  docker:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      "      - uses: docker/build-push-action@v6",
      "        with:",
      "          context: .",
      "",
    ].join("\n"),
  );
  const target = path.join(root, dockerfilePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, text);
  return root;
}

async function findingsFor(root: string) {
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 200,
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

const javaDockerfile = (image: string) =>
  [
    `FROM ${image}`,
    "WORKDIR /app",
    "COPY target/app.jar .",
    'ENTRYPOINT ["java", "-jar", "app.jar"]',
    "",
  ].join("\n");

test("repository path containing dev does not skip a normal Dockerfile", async () => {
  const base = await dirs.create("apl-jdk-runtime-absolute-");
  const repo = path.join(base, "dev", "myrepo");
  await mkdir(repo, { recursive: true });
  const workflowDir = path.join(repo, ".github", "workflows");
  await mkdir(workflowDir, { recursive: true });
  await writeFile(
    path.join(workflowDir, "docker.yml"),
    [
      "name: docker",
      "on: push",
      "jobs:",
      "  docker:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      "      - uses: docker/build-push-action@v6",
      "        with:",
      "          context: .",
      "",
    ].join("\n"),
  );
  await writeFile(path.join(repo, "Dockerfile"), javaDockerfile("eclipse-temurin:21-jdk"));

  const findings = await findingsFor(repo);
  expect(findings).toHaveLength(1);
});

test("repo-relative dev Dockerfile remains excluded", async () => {
  const root = await createRepo(
    "apl-jdk-runtime-relative-dev-",
    "test/Dockerfile",
    javaDockerfile("eclipse-temurin:21-jdk"),
  );
  expect(await findingsFor(root)).toEqual([]);
});

test.each(["eclipse-temurin:21", "eclipse-temurin:21-alpine"])(
  "%s is treated as a JDK image",
  async (image) => {
    const root = await createRepo("apl-jdk-runtime-temurin-", "Dockerfile", javaDockerfile(image));
    expect(await findingsFor(root)).toHaveLength(1);
  },
);

test.each(["eclipse-temurin:21-jre", "eclipse-temurin:21-jre-alpine"])(
  "%s is excluded as a JRE image",
  async (image) => {
    const root = await createRepo(
      "apl-jdk-runtime-temurin-jre-",
      "Dockerfile",
      javaDockerfile(image),
    );
    expect(await findingsFor(root)).toEqual([]);
  },
);
