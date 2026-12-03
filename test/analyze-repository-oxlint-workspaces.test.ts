import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
const tsrsId = "prefer-tsrs-over-tsgolint";
const typeCheckId = "prefer-oxlint-type-check-over-tsc";
afterEach(async () => dirs.cleanup());

function manifest(deps: Record<string, string>, scripts: Record<string, unknown> = {}) {
  return JSON.stringify({ devDependencies: deps, scripts }, null, 2);
}

async function analyze(files: Record<string, string>) {
  const root = await dirs.create("apl-oxlint-workspaces-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => [tsrsId, typeCheckId].includes(finding.ruleId));
}

const stack = { oxlint: "1.95.0", "oxlint-tsgolint": "7.0.2003", typescript: "7.0.2" };

test("child-only backend dependency opens the linting gate without a root manifest or scripts", async () => {
  const findings = await analyze({
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
    "packages/app/package.json": manifest({ "oxlint-tsgolint": "7.0.2003" }),
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.ruleId).toBe(tsrsId);
  expect(findings[0]?.location.path).toBe("packages/app/package.json");
  expect(findings[0]?.aiHandoff).toContain("packages/app/package.json");
});

test("a root's adopted tsrs cannot suppress an unadopted child; legacy/unknown siblings remain silent", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({
      workspaces: ["packages/*"],
      devDependencies: { ...stack, tsrs: "0.23.0" },
    }),
    "packages/app/package.json": manifest(stack),
    "packages/adopted/package.json": manifest({ ...stack, tsrs: "0.23.0" }),
    "packages/legacy/package.json": manifest({
      oxlint: "1.95.0",
      "oxlint-tsgolint": "0.24.0",
      typescript: "6.0.3",
    }),
    "packages/unknown/package.json": manifest({ "oxlint-tsgolint": "catalog:" }),
    "packages/plain/package.json": manifest({ typescript: "7.0.2" }),
  });
  expect(findings.map((f) => [f.ruleId, f.location.path])).toEqual([
    [tsrsId, "packages/app/package.json"],
  ]);
});

test.each([
  { command: "pnpx tsrs --lint", suppressed: true },
  { command: "tsrs-lint .", suppressed: true },
  { command: "echo 'tsrs --lint'", suppressed: false },
  { command: "echo ready # tsrs --lint", suppressed: false },
  { command: "cd ../adopted && tsrs --lint", suppressed: false },
  { command: "pnpm --filter adopted exec tsrs --lint", suppressed: false },
])("tsrs adoption is actual and local: %j", async ({ command, suppressed }) => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest(stack, { lint: command }),
  });
  expect(findings.filter((f) => f.ruleId === tsrsId)).toHaveLength(suppressed ? 0 : 1);
});

test.each([
  { backend: "<8.0.0 >=7.0.0", ts: "6.0.3", expected: true },
  { backend: "0.24.0", ts: "npm:typescript@7.0.2", expected: true },
  { backend: ">=6.0.0 <8.0.0", ts: "6.0.3", expected: false },
  { backend: "catalog:", ts: "7.0.2", expected: false },
  { backend: "npm:other@7.0.0", ts: "7.0.2", expected: false },
  { backend: "0.24.0", ts: "<8.0.0 >=6.0.0", expected: false },
])("TS7 evidence is range-wide and identity-aware: %j", async ({ backend, ts, expected }) => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest({ "oxlint-tsgolint": backend, typescript: ts }),
  });
  expect(findings).toHaveLength(expected ? 1 : 0);
});

test("type-check prerequisites are local; a modern root/child cannot make a legacy sibling ready", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({
      workspaces: ["packages/*"],
      devDependencies: { ...stack, tsrs: "0.23.0" },
    }),
    "packages/ready/package.json": manifest(
      { ...stack, tsrs: "0.23.0" },
      { check: "tsc --noEmit" },
    ),
    "packages/legacy/package.json": manifest(
      { oxlint: "1.40.0", "oxlint-tsgolint": "0.24.0", typescript: "6.0.3" },
      { check: "tsc --noEmit" },
    ),
    "packages/plain/package.json": manifest({ typescript: "7.0.2" }, { check: "tsc --noEmit" }),
  });
  const checks = findings.filter((f) => f.ruleId === typeCheckId);
  expect(checks).toHaveLength(2);
  const ready = checks.find((f) => f.location.path === "packages/ready/package.json")!;
  const legacy = checks.find((f) => f.location.path === "packages/legacy/package.json")!;
  expect(ready.suggestion).toContain("already meet the type-check prerequisites");
  expect(ready.aiHandoff).toContain("packages/ready/package.json");
  expect(legacy.suggestion).toContain("upgrade oxlint");
  expect(legacy.suggestion).toContain("verify/install a current backend");
  expect(legacy.suggestion).toContain("move to TypeScript 7.0+");
  expect(legacy.suggestion).not.toContain("already meet");
});

test("pnpm importer versions resolve local catalog prerequisites, not the root's pin", async () => {
  const findings = await analyze({
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
    "package.json": manifest({ oxlint: "1.40.0", typescript: "6.0.3" }),
    "packages/app/package.json": manifest(
      {
        oxlint: "catalog:",
        typescript: "catalog:",
        "oxlint-tsgolint": "catalog:",
      },
      { check: "tsc --noEmit" },
    ),
    "pnpm-lock.yaml": `lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      oxlint: {specifier: 1.40.0, version: 1.40.0}
      typescript: {specifier: 6.0.3, version: 6.0.3}
  packages/app:
    devDependencies:
      oxlint: {specifier: 'catalog:', version: 1.95.0}
      typescript: {specifier: 'catalog:', version: 7.0.2}
      oxlint-tsgolint: {specifier: 'catalog:', version: 7.0.2003(typescript@7.0.2)}
`,
  });
  expect(findings).toHaveLength(2);
  expect(findings.every((f) => f.location.path === "packages/app/package.json")).toBe(true);
  expect(findings.find((f) => f.ruleId === typeCheckId)?.suggestion).toContain("already meet");
});

test("only explicit no-emit checks in the same package are candidates; build/declarations stay intact", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest(
      { ...stack, tsrs: "0.23.0" },
      {
        safe: "tsc --noEmit -p ./tsconfig.json",
        build: "tsc -b",
        declarations: "tsc --emitDeclarationOnly",
        enabledEmit: "tsc --noEmit false",
        lastFalse: "tsc --noEmit true --noEmit false",
        cwd: "cd ../other && tsc --noEmit",
        externalProject: "tsc --noEmit -p ../other/tsconfig.json",
        dynamicProject: "tsc --noEmit --project $TSCONFIG",
        prefix: "pnpm -C ../other exec tsc --noEmit",
        pinned: "npx tsc@5.0.0 --noEmit",
        display: 'echo "tsc --noEmit"',
        mixed: "tsc --noEmit && tsc --emitDeclarationOnly",
      },
    ),
  });
  expect(findings).toHaveLength(2);
  expect(findings.every((f) => f.ruleId === typeCheckId)).toBe(true);
  expect(findings.map((f) => f.message).join(" ")).toContain('script "safe"');
  expect(findings.map((f) => f.message).join(" ")).toContain('script "mixed"');
  expect(findings.every((f) => f.aiHandoff.includes("separate declaration/build emit"))).toBe(true);
});

test("unknown versions and unrelated tsrs aliases cannot claim ready prerequisites", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest(
      {
        oxlint: "catalog:",
        typescript: "catalog:",
        tsrs: "npm:other@1.0.0",
      },
      { check: "tsc --noEmit" },
    ),
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.suggestion).not.toContain("already meet");
});

test("an alias to an unrelated package is not oxlint evidence", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest(
      {
        oxlint: "npm:other@1.95.0",
        tsrs: "0.23.0",
        typescript: "7.0.2",
      },
      { check: "tsc --noEmit" },
    ),
  });
  expect(findings).toHaveLength(0);
});

test("tsrs alone requires oxlint 1.92 auto-detection; a v7 tsgolint fallback remains usable", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/old/package.json": manifest(
      {
        oxlint: "1.75.0",
        tsrs: "0.23.0",
        typescript: "7.0.2",
      },
      { check: "tsc --noEmit" },
    ),
    "packages/new/package.json": manifest(
      {
        oxlint: "1.92.0",
        tsrs: "0.23.0",
        typescript: "7.0.2",
      },
      { check: "tsc --noEmit" },
    ),
    "packages/fallback/package.json": manifest(
      {
        oxlint: "1.75.0",
        tsrs: "0.23.0",
        "oxlint-tsgolint": "7.0.2003",
        typescript: "7.0.2",
      },
      { check: "tsc --noEmit" },
    ),
  });
  expect(findings).toHaveLength(3);
  const old = findings.find((f) => f.location.path === "packages/old/package.json")!;
  expect(old.suggestion).not.toContain("already meet");
  expect(old.suggestion).toContain(">=1.92.0");
  expect(
    findings.find((f) => f.location.path === "packages/new/package.json")?.suggestion,
  ).toContain("already meet");
  expect(
    findings.find((f) => f.location.path === "packages/fallback/package.json")?.suggestion,
  ).toContain("already meet");
});

test("fixtures, excluded and malformed siblings do not corrupt valid workspace diagnostics", async () => {
  const child = manifest(stack, { check: "tsc --noEmit" });
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["**", "!packages/excluded"] }),
    "packages/app/package.json": child,
    "packages/excluded/package.json": child,
    "packages/broken/package.json": "{",
    "test/fixtures/example/package.json": child,
    "dist/app/package.json": child,
  });
  expect(findings).toHaveLength(2);
  expect(findings.every((f) => f.location.path === "packages/app/package.json")).toBe(true);
});
