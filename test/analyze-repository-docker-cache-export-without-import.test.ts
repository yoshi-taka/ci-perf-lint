import { afterEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import { applySuggestedEdits } from "../src/fix-engine.ts";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import {
  createTempDirTracker,
  getWorkflowFocusedFixtureReport,
  writeRepositoryFiles,
} from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

const options = { targetPath: ".", topCount: 100, mode: "strict" as const };
const ruleId = "docker-cache-export-without-import";

async function findings(workflow: Record<string, unknown>) {
  const root = await tempDirs.create("apl-docker-cache-wiring-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify(workflow),
  });
  const report = await analyzeRepository({ cwd: root, ...options });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

function buildStep(withValues: Record<string, unknown>) {
  return { uses: "docker/build-push-action@v6", with: withValues };
}

function workflowWithSteps(steps: Record<string, unknown>[]) {
  return {
    name: "CI",
    on: { push: null, pull_request: null },
    jobs: {
      build: {
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "actions/checkout@v4" }, ...steps],
      },
    },
  };
}

async function findingsFromFiles(files: Record<string, string>) {
  const root = await tempDirs.create("apl-docker-cache-raw-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({ cwd: root, ...options });
  return {
    root,
    findings: report.findings.filter((finding) => finding.ruleId === ruleId),
  };
}

describe(ruleId, () => {
  test("fixture baseline fires once and the wired fixture stays silent", async () => {
    const like = await getWorkflowFocusedFixtureReport(
      fixtures.dockerCacheExportWithoutImportLike,
      options,
    );
    expect(like.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(1);

    const ok = await getWorkflowFocusedFixtureReport(
      fixtures.dockerCacheExportWithoutImportOk,
      options,
    );
    expect(ok.findings.filter((finding) => finding.ruleId === ruleId)).toHaveLength(0);
  });

  test("flags a default-scope export without an import", async () => {
    const matches = await findings(
      workflowWithSteps([buildStep({ "cache-to": "type=gha,mode=max" })]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.severity).toBe("warning");
    expect(matches[0]?.message).toContain('"buildkit"');
  });

  test("does not suggest an edit for a flow-style with map", async () => {
    const result = await findingsFromFiles({
      ".github/workflows/ci.yml": [
        "name: CI",
        "on: push",
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: docker/build-push-action@v6",
        "        with: {cache-to: 'type=gha,scope=app'}",
        "",
      ].join("\n"),
    });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.edits).toBeUndefined();
  });

  test("targets a composite action file with offsets from that file", async () => {
    const actionPath = "actions/build/action.yml";
    const result = await findingsFromFiles({
      ".github/workflows/ci.yml": [
        "name: CI",
        "on: push",
        "jobs:",
        "  build:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: ./actions/build",
        "",
      ].join("\n"),
      [actionPath]: [
        "name: Build",
        "runs:",
        "  using: composite",
        "  steps:",
        "    - uses: docker/build-push-action@v6",
        "      with:",
        "        cache-to: type=gha,scope=app",
        "",
      ].join("\n"),
    });

    expect(result.findings).toHaveLength(1);
    const edits = result.findings[0]?.edits ?? [];
    expect(edits).toHaveLength(1);
    expect(edits[0]?.path).toBe(actionPath);

    await applySuggestedEdits(result.findings, result.root, { write: true });
    const actionSource = await readFile(path.join(result.root, actionPath), "utf8");
    expect(actionSource).toContain("        cache-from: type=gha,scope=app");
    expect(actionSource.split("\n").length).toBe(9);
    const workflowSource = await readFile(
      path.join(result.root, ".github/workflows/ci.yml"),
      "utf8",
    );
    expect(workflowSource).not.toContain("cache-from");
  });

  test("does not flag a matching default-scope import", async () => {
    expect(
      await findings(
        workflowWithSteps([
          buildStep({ "cache-from": "type=gha", "cache-to": "type=gha,mode=max" }),
        ]),
      ),
    ).toHaveLength(0);
  });

  test("flags a scope mismatch", async () => {
    expect(
      await findings(
        workflowWithSteps([
          buildStep({ "cache-from": "type=gha,scope=worker", "cache-to": "type=gha,scope=app" }),
        ]),
      ),
    ).toHaveLength(1);
  });

  test.each([
    "version=2",
    "url=https://cache.example.com",
    "url_v2=https://cache.example.com",
    "repository=owner/app",
  ])("keeps the warning without an edit for cache-to %s", async (parameter) => {
    const matches = await findings(
      workflowWithSteps([buildStep({ "cache-to": `type=gha,scope=app,${parameter}` })]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.edits).toBeUndefined();
  });

  test("does not suggest an edit when cache-from exists without the export's version", async () => {
    const matches = await findings(
      workflowWithSteps([
        buildStep({
          "cache-from": "type=gha,scope=app",
          "cache-to": "type=gha,scope=app,version=2",
        }),
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.edits).toBeUndefined();
  });

  test("suggests the import edit for a scope-only export", async () => {
    const matches = await findings(
      workflowWithSteps([buildStep({ "cache-to": "type=gha,scope=app" })]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.edits?.[0]?.replacement).toContain("cache-from: type=gha,scope=app");
  });

  test("does not flag a matching version import", async () => {
    expect(
      await findings(
        workflowWithSteps([
          buildStep({
            "cache-from": "type=gha,scope=app,version=2",
            "cache-to": "type=gha,scope=app,version=2",
          }),
        ]),
      ),
    ).toHaveLength(0);
  });

  test("ignores non-GHA cache backends", async () => {
    expect(
      await findings(
        workflowWithSteps([buildStep({ "cache-to": "type=registry,ref=example/app:cache" })]),
      ),
    ).toHaveLength(0);
  });

  test("summarizes multiple unmatched scopes in one finding", async () => {
    const matches = await findings(
      workflowWithSteps([
        buildStep({ "cache-to": "type=gha,scope=app" }),
        buildStep({ "cache-to": "type=gha,scope=worker" }),
      ]),
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.message).toContain('"app"');
    expect(matches[0]?.message).toContain('"worker"');
  });
});
