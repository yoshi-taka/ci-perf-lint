import { afterEach, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { applySuggestedEdits } from "../src/fix-engine.ts";
import type { Diagnostic, SuggestedEdit } from "../src/types.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

function finding(edits: SuggestedEdit[]): Diagnostic {
  return {
    ruleId: "test-rule",
    severity: "warning",
    confidence: "high",
    docsPath: "docs/rules/test-rule.md",
    workflow: ".github/workflows/ci.yml",
    location: { path: ".github/workflows/ci.yml", line: 1, column: 1 },
    message: "test",
    why: "why",
    suggestion: "suggest",
    measurementHint: "measure",
    aiHandoff: "handoff",
    score: 1,
    edits,
  };
}

const filePath = ".github/workflows/ci.yml";
const original = "name: CI\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n";

describe("applySuggestedEdits", () => {
  test("applies non-overlapping edits and renders a diff", async () => {
    const root = await tempDirs.create("apl-fix-engine-");
    await writeRepositoryFiles(root, { [filePath]: original });
    const insertAt = original.indexOf("\n", original.indexOf("runs-on")) + 1;

    const outcome = await applySuggestedEdits(
      [
        finding([
          {
            path: filePath,
            start: insertAt,
            end: insertAt,
            replacement: "    timeout-minutes: 30\n",
          },
          {
            path: filePath,
            start: original.indexOf("ubuntu-latest"),
            end: original.indexOf("ubuntu-latest") + "ubuntu-latest".length,
            replacement: "ubuntu-24.04",
          },
        ]),
      ],
      root,
      { write: false },
    );

    expect(outcome.applied).toBe(2);
    expect(outcome.skipped).toBe(0);
    expect(outcome.changedFiles).toEqual([filePath]);
    expect(outcome.diff).toContain("--- a/.github/workflows/ci.yml");
    expect(outcome.diff).toContain("@@");
    expect(outcome.diff).toContain("-    runs-on: ubuntu-latest");
    expect(outcome.diff).toContain("+    runs-on: ubuntu-24.04");
    expect(outcome.diff).toContain("+    timeout-minutes: 30");
    expect(await readFile(path.join(root, filePath), "utf8")).toBe(original);
  });

  test("writes the file when requested", async () => {
    const root = await tempDirs.create("apl-fix-engine-write-");
    await writeRepositoryFiles(root, { [filePath]: original });
    const start = original.indexOf("ubuntu-latest");

    await applySuggestedEdits(
      [
        finding([
          {
            path: filePath,
            start,
            end: start + "ubuntu-latest".length,
            replacement: "ubuntu-24.04",
          },
        ]),
      ],
      root,
      { write: true },
    );

    expect(await readFile(path.join(root, filePath), "utf8")).toBe(
      original.replace("ubuntu-latest", "ubuntu-24.04"),
    );
  });

  test("deduplicates identical edits and skips overlaps", async () => {
    const root = await tempDirs.create("apl-fix-engine-overlap-");
    await writeRepositoryFiles(root, { [filePath]: original });
    const start = original.indexOf("ubuntu-latest");
    const edit: SuggestedEdit = { path: filePath, start, end: start + 5, replacement: "X" };

    const outcome = await applySuggestedEdits(
      [
        finding([edit]),
        finding([edit]),
        finding([{ path: filePath, start: start + 2, end: start + 8, replacement: "Y" }]),
      ],
      root,
      { write: false },
    );

    expect(outcome.applied).toBe(1);
    expect(outcome.skipped).toBe(1);
  });
});
