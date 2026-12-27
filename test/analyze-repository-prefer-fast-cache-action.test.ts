import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { fixtures } from "./fixtures.ts";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());
const id = "prefer-fast-cache-action";
const meta = { id, severity: "warning" } as const;

async function scan(
  steps: readonly Record<string, unknown>[],
  job: Record<string, unknown> = {},
  workflow: Record<string, unknown> = {},
) {
  const cwd = await tempDirs.create("apl-prefer-fast-cache-action-");
  await writeRepositoryFiles(cwd, {
    "package.json": '{"name":"example"}',
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      ...workflow,
      jobs: { test: { "runs-on": "ubuntu-latest", ...job, steps } },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    meta,
  );
  return report.findings.filter((finding) => finding.ruleId === id);
}

test.each([
  [fixtures.preferFastCacheActionLike, 1],
  [fixtures.preferFastCacheActionOk, 0],
] as const)("Fast Cache Action recommendation fixtures: %s", async (cwd, count) => {
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    meta,
  );
  expect(report.findings.filter((finding) => finding.ruleId === id)).toHaveLength(count);
});

test("treats Fast Cache Action as a manual dependency cache step", async () => {
  const report = await analyzeRepositoryForRule(
    { cwd: fixtures.preferFastCacheActionOk, targetPath: ".", mode: "strict", topCount: 1000 },
    meta,
  );
  expect(
    report.findings.filter((finding) => finding.ruleId === "missing-dependency-cache"),
  ).toHaveLength(0);
});

test.each(["actions/cache@v4", "actions/cache/restore@v5", "actions/cache/save@v4"])(
  "recommends Fast Cache Action for %s",
  async (uses) => {
    const findings = await scan([
      { uses: "actions/checkout@v4" },
      { uses, with: { path: "~/.npm", key: "npm" } },
      { run: "npm ci" },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain('Job "test"');
    expect(findings[0]?.message).toContain(uses);
    expect(findings[0]?.suggestion).toContain("yoshi-taka/fast-cache-action");
    expect(findings[0]?.suggestion).not.toContain('"test"');
  },
);

test("emits one diagnostic per job and lists sorted action references", async () => {
  const findings = await scan([
    { uses: "actions/cache/save@v4", with: { path: "~/.npm", key: "npm" } },
    { uses: "actions/cache@v4", with: { path: "~/.npm", key: "npm" } },
    { uses: "actions/cache@v4", with: { path: "~/.npm", key: "other" } },
  ]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("`actions/cache/save@v4`, `actions/cache@v4`");
});

test("recognizes action references case-insensitively", async () => {
  expect(await scan([{ uses: "Actions/Cache@v4" }])).toHaveLength(1);
});

test.each([
  { label: "fast-cache-action main", uses: "yoshi-taka/fast-cache-action@v0.4.1" },
  { label: "fast-cache-action restore", uses: "yoshi-taka/fast-cache-action/restore@v0.4.1" },
  { label: "fast-cache-action save", uses: "yoshi-taka/fast-cache-action/save@v0.4.1" },
])("skips a job already using $label", async ({ uses }) => {
  expect(
    await scan([{ uses }, { uses: "actions/cache@v4", with: { path: "~/.npm", key: "npm" } }]),
  ).toHaveLength(0);
});

test("still recommends in another job when only one job uses Fast Cache Action", async () => {
  const cwd = await tempDirs.create("apl-prefer-fast-cache-action-mixed-");
  await writeRepositoryFiles(cwd, {
    "package.json": '{"name":"example"}',
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      jobs: {
        migrated: {
          "runs-on": "ubuntu-latest",
          steps: [{ uses: "yoshi-taka/fast-cache-action@v0.4.1" }],
        },
        legacy: {
          "runs-on": "ubuntu-latest",
          steps: [{ uses: "actions/cache@v4", with: { path: "~/.npm", key: "npm" } }],
        },
      },
    }),
  });
  const report = await analyzeRepository({
    cwd,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  const findings = report.findings.filter((finding) => finding.ruleId === id);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain('Job "legacy"');
});

test.each([
  { label: "statically disabled step", candidate: { uses: "actions/cache@v4", if: false } },
  { label: "similar but different action", candidate: { uses: "actions/cache-extra@v4" } },
  { label: "different cache action", candidate: { uses: "useblacksmith/cache@v1" } },
])("does not flag $label", async ({ candidate }) => {
  expect(await scan([candidate])).toHaveLength(0);
});

test("skips statically disabled jobs", async () => {
  const findings = await scan([{ uses: "actions/cache@v4" }], { if: false });
  expect(findings).toHaveLength(0);
});

test.each([
  { mode: "none", restoreUses: "actions/cache/restore@v4", saveUses: "actions/cache/save@v4" },
  {
    mode: "write-only",
    restoreUses: "actions/cache/restore@v4",
    saveUses: "actions/cache/save@v4",
  },
  { mode: "read", restoreUses: "actions/cache/restore@v4", saveUses: "actions/cache/save@v4" },
])("respects cache-mode $mode", async ({ mode, restoreUses, saveUses }) => {
  const restore = await scan([{ uses: restoreUses }], { "cache-mode": mode });
  const save = await scan([{ uses: saveUses }], { "cache-mode": mode });
  const combined = await scan([{ uses: "actions/cache@v4" }], { "cache-mode": mode });
  const expected =
    mode === "none"
      ? { restore: 0, save: 0, combined: 0 }
      : mode === "write-only"
        ? { restore: 0, save: 1, combined: 1 }
        : { restore: 1, save: 0, combined: 1 };
  expect({ restore: restore.length, save: save.length, combined: combined.length }).toEqual(
    expected,
  );
});

test("workflow-level cache-mode none suppresses the recommendation", async () => {
  const findings = await scan([{ uses: "actions/cache@v4" }], {}, { "cache-mode": "none" });
  expect(findings).toHaveLength(0);
});
