import { afterEach, describe, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const options = { targetPath: ".", topCount: 100, mode: "strict" as const };

async function analyze(files: Record<string, string>, target?: string) {
  const root = await tempDirs.create("apl-dockerfile-context-");
  await writeRepositoryFiles(root, {
    ".github/workflows/docker.yml": [
      "name: Docker",
      "on: push",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: docker/build-push-action@v6",
      "        with:",
      "          context: .",
      "          file: Dockerfile.prod",
      ...(target ? [`          target: ${target}`] : []),
      "",
    ].join("\n"),
    ...files,
  });
  return analyzeRepository({ cwd: root, ...options });
}

describe("dockerignore selection", () => {
  test("a Dockerfile-specific dockerignore suppresses the missing warning", async () => {
    const report = await analyze({
      "Dockerfile.prod": "FROM node:22\n",
      "Dockerfile.prod.dockerignore": "node_modules\n",
      "node_modules/.keep": "",
    });
    expect(
      report.findings.some(
        (finding) => finding.ruleId === "missing-dockerignore-for-build-context",
      ),
    ).toBe(false);
  });

  test("the Dockerfile-specific dockerignore takes priority over the context file", async () => {
    const report = await analyze({
      "Dockerfile.prod": "FROM node:22\n",
      "Dockerfile.prod.dockerignore": ".git\n",
      ".dockerignore": "node_modules\n",
      "node_modules/.keep": "",
    });
    const finding = report.findings.find(
      (candidate) => candidate.ruleId === "dockerignore-misses-noisy-build-context-paths",
    );
    expect(finding?.location.path).toBe("Dockerfile.prod.dockerignore");
    expect(finding?.message).toContain("node_modules");
  });
});

describe("copy-order reachability", () => {
  test("does not inspect an unreachable test stage", async () => {
    const report = await analyze(
      {
        "Dockerfile.prod": [
          "FROM node:22 AS test",
          "COPY . .",
          "RUN npm ci",
          "",
          "FROM node:22 AS runtime",
          "COPY package*.json ./",
          "RUN npm ci",
          "",
        ].join("\n"),
      },
      "runtime",
    );
    expect(
      report.findings.some((finding) => finding.ruleId === "dockerfile-copies-all-before-deps"),
    ).toBe(false);
  });

  test("heredoc text does not reset broad COPY detection", async () => {
    const report = await analyze({
      "Dockerfile.prod": [
        "FROM python:3.12",
        "COPY . .",
        "RUN <<EOF",
        "python - <<'PY'",
        "from pathlib import Path",
        "PY",
        "EOF",
        "RUN pip install -r requirements.txt",
        "",
      ].join("\n"),
    });
    const finding = report.findings.find(
      (candidate) => candidate.ruleId === "dockerfile-copies-all-before-deps",
    );
    expect(finding).toBeDefined();
  });

  test("continuation lines are inspected as one instruction", async () => {
    const report = await analyze({
      "Dockerfile.prod": ["FROM node:22", "COPY \\", "  . /app", "RUN \\", "  npm ci", ""].join(
        "\n",
      ),
    });
    const finding = report.findings.find(
      (candidate) => candidate.ruleId === "dockerfile-copies-all-before-deps",
    );
    expect(finding).toBeDefined();
  });

  test("a broad COPY inside the target stage is still flagged", async () => {
    const report = await analyze(
      {
        "Dockerfile.prod": ["FROM node:22 AS runtime", "COPY . .", "RUN npm ci", ""].join("\n"),
      },
      "runtime",
    );
    const findings = report.findings.filter(
      (candidate) => candidate.ruleId === "dockerfile-copies-all-before-deps",
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]?.location.line).toBe(2);
  });
});
