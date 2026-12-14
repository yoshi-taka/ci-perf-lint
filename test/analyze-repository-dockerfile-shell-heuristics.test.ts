import { afterEach, describe, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const options = { targetPath: ".", topCount: 100, mode: "strict" as const };
const manifests = {
  "package-lock.json": '{"lockfileVersion":3,"packages":{}}',
  "package.json": '{"name":"sample"}',
  "pnpm-lock.yaml": "lockfileVersion: 9\n",
  "yarn.lock": "# yarn\n",
  "bun.lock": "",
  "uv.lock": "version = 1\n",
  "pyproject.toml": '[project]\nname = "sample"\n',
  "Cargo.toml": '[package]\nname = "sample"\n',
  "Cargo.lock": "version = 3\n",
};

async function findings(dockerfile: string, ruleId: string) {
  const root = await tempDirs.create("apl-dockerfile-shell-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": [
      "name: CI",
      "on: push",
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - run: docker build .",
    ].join("\n"),
    Dockerfile: dockerfile,
    ...manifests,
  });
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

describe("Dockerfile install heuristics use command position", () => {
  test.each([
    ['RUN echo "npm install"', "dockerfile-uses-npm-install-with-lockfile"],
    ['RUN echo "yarn install"', "dockerfile-yarn-install-without-immutable-lockfile"],
    ['RUN echo "bun install"', "dockerfile-bun-install-without-frozen-lockfile"],
    ['RUN echo "uv sync"', "dockerfile-uv-sync-without-frozen-lockfile"],
    ['RUN echo "cargo install foo"', "dockerfile-cargo-install-without-locked"],
    ["RUN echo pnpm install", "dockerfile-pnpm-install-without-frozen-lockfile"],
  ])("ignores displayed text: %s", async (instruction, ruleId) => {
    expect(await findings(`FROM node:22\n${instruction}\n`, ruleId)).toHaveLength(0);
  });

  test("keeps a real install after an echo", async () => {
    const matches = await findings(
      "FROM node:22\nRUN echo start && npm install\n",
      "dockerfile-uses-npm-install-with-lockfile",
    );
    expect(matches).toHaveLength(1);
  });

  test.each([
    ["npm install", "dockerfile-uses-npm-install-with-lockfile"],
    ["yarn install", "dockerfile-yarn-install-without-immutable-lockfile"],
    ["bun install", "dockerfile-bun-install-without-frozen-lockfile"],
    ["uv sync", "dockerfile-uv-sync-without-frozen-lockfile"],
    ["cargo install foo", "dockerfile-cargo-install-without-locked"],
    ["pnpm install", "dockerfile-pnpm-install-without-frozen-lockfile"],
  ])("keeps a real %s", async (command, ruleId) => {
    expect(await findings(`FROM node:22\nRUN ${command}\n`, ruleId)).toHaveLength(1);
  });

  test("ignores install text inside a heredoc", async () => {
    expect(
      await findings(
        ["FROM node:22", "RUN <<EOF", "npm install", "EOF", ""].join("\n"),
        "dockerfile-uses-npm-install-with-lockfile",
      ),
    ).toHaveLength(0);
  });
});
