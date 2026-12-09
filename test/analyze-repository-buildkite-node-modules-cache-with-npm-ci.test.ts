import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createTempDirTracker, memoizedAnalyzeRepository } from "./helpers.ts";
import { stringify } from "yaml";

const tempDirs = createTempDirTracker();

afterEach(async () => {
  await tempDirs.cleanup();
});

const ruleId = "buildkite-node-modules-cache-with-npm-ci";

async function findingsFor(pipeline: unknown) {
  const root = await tempDirs.create("apl-bk-node-modules-npm-ci-");
  const dir = path.join(root, ".buildkite");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "pipeline.yml"), stringify(pipeline));
  const report = await memoizedAnalyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 20,
    mode: "strict",
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

describe(ruleId, () => {
  test.each([
    ["cache plugin with a string path", "cache#v1", { path: "node_modules" }],
    ["cache plugin with a paths array", "cache#v1", { paths: ["packages/app/node_modules"] }],
    ["cacher plugin", "example/cacher#v1", { path: "node_modules" }],
  ])("flags %s beside npm ci in the same step", async (_name, plugin, config) => {
    const found = await findingsFor({
      steps: [
        {
          label: "Install and test",
          plugins: [{ [plugin]: config }],
          command: "npm ci && npm test",
        },
      ],
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe("warning");
    expect(found[0]?.message).toContain("npm ci");
  });

  test("does not flag a download-cache-only plugin path", async () => {
    const found = await findingsFor({
      steps: [
        {
          label: "Install and test",
          plugins: [{ "cache#v1": { path: "~/.npm" } }],
          command: "npm ci && npm test",
        },
      ],
    });
    expect(found).toHaveLength(0);
  });

  test("does not flag npm install beside a node_modules cache", async () => {
    const found = await findingsFor({
      steps: [
        {
          label: "Install and test",
          plugins: [{ "cache#v1": { path: "node_modules" } }],
          command: "npm install && npm test",
        },
      ],
    });
    expect(found).toHaveLength(0);
  });

  test("does not flag when cache and npm ci are in different steps", async () => {
    const found = await findingsFor({
      steps: [
        {
          label: "Restore",
          plugins: [{ "cache#v1": { path: "node_modules" } }],
          command: "npm test",
        },
        { label: "Install", command: "npm ci" },
      ],
    });
    expect(found).toHaveLength(0);
  });

  test("does not flag a node_modules existence-guarded npm ci", async () => {
    const found = await findingsFor({
      steps: [
        {
          label: "Install and test",
          plugins: [{ "cache#v1": { path: "node_modules" } }],
          command: "[ ! -d node_modules ] && npm ci && npm test",
        },
      ],
    });
    expect(found).toHaveLength(0);
  });

  test("does not flag a skipped step", async () => {
    const found = await findingsFor({
      steps: [
        {
          label: "Install and test",
          skip: true,
          plugins: [{ "cache#v1": { path: "node_modules" } }],
          command: "npm ci && npm test",
        },
      ],
    });
    expect(found).toHaveLength(0);
  });

  test("does not flag node_modules paths on non-cache plugins", async () => {
    const found = await findingsFor({
      steps: [
        {
          label: "Install and test",
          plugins: [{ "example/docker#v1": { path: "node_modules" } }],
          command: "npm ci && npm test",
        },
      ],
    });
    expect(found).toHaveLength(0);
  });
});
