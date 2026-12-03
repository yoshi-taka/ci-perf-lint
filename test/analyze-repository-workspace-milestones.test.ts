import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
const tsId = "prefer-typescript-5-performance-milestone";
const vitestId = "prefer-vitest-performance-milestone";
afterEach(async () => dirs.cleanup());

function manifest(deps: Record<string, string>, extra: Record<string, unknown> = {}) {
  return JSON.stringify({ ...extra, devDependencies: deps }, null, 2);
}

async function analyze(files: Record<string, string>) {
  const root = await dirs.create("apl-workspace-milestones-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => [tsId, vitestId].includes(finding.ruleId));
}

test("TypeScript milestones use each child version and declaration-publishing exemption", async () => {
  const findings = await analyze({
    "package.json": manifest(
      { typescript: "5.1.6" },
      {
        workspaces: ["packages/*"],
        types: "./index.d.ts",
      },
    ),
    "packages/early/package.json": manifest({ typescript: "5.1.6" }),
    "packages/middle/package.json": manifest({ typescript: "5.3.3" }),
    "packages/later/package.json": manifest({ typescript: "5.8.3" }),
    "packages/current/package.json": manifest({ typescript: "5.9.3" }),
    "packages/types/package.json": manifest({ typescript: "5.1.6" }, { types: "./index.d.ts" }),
    "packages/typings/package.json": manifest({ typescript: "5.1.6" }, { typings: "./index.d.ts" }),
    "packages/unknown/package.json": manifest({}),
    "packages/next/package.json": manifest({ typescript: "6.0.0" }),
  });
  expect(findings).toHaveLength(3);
  for (const [name, milestone] of [
    ["early", "2"],
    ["middle", "5"],
    ["later", "9"],
  ]) {
    const finding = findings.find((f) => f.location.path === `packages/${name}/package.json`)!;
    expect(finding.message).toContain(`5.${milestone} speed milestone`);
    expect(finding.aiHandoff).toContain(`packages/${name}/package.json`);
    expect(finding.severity).toBe("warning");
    expect(finding.location.line).toBe(3);
  }
});

test("one child publishing types cannot suppress its nonpublishing sibling", async () => {
  const findings = await analyze({
    "package.json": manifest({}, { workspaces: ["packages/*"] }),
    "packages/types/package.json": manifest(
      { typescript: "5.8.3", vitest: "4.0.0" },
      { types: "index.d.ts" },
    ),
    "packages/app/package.json": manifest({ typescript: "5.8.3", vitest: "5.0.0" }),
  });
  expect(findings.map((f) => [f.ruleId, f.location.path])).toEqual([
    [tsId, "packages/app/package.json"],
    [vitestId, "packages/types/package.json"],
  ]);
});

test("Vitest upgrade stages are local rather than copied from root or siblings", async () => {
  const findings = await analyze({
    "package.json": manifest({ vitest: "5.0.0" }, { workspaces: ["packages/*"] }),
    "packages/two/package.json": manifest({ vitest: "2.1.9" }),
    "packages/three/package.json": manifest({ vitest: "3.2.4" }),
    "packages/four/package.json": manifest({ vitest: "4.1.0" }),
    "packages/five/package.json": manifest({ vitest: "5.0.0" }),
    "packages/unknown/package.json": manifest({}),
  });
  expect(findings).toHaveLength(3);
  for (const [name, milestone] of [
    ["two", "3"],
    ["three", "4"],
    ["four", "5"],
  ]) {
    const finding = findings.find((f) => f.location.path === `packages/${name}/package.json`)!;
    expect(finding.message).toContain(`Vitest ${milestone} speed milestone`);
    expect(finding.aiHandoff).toContain(`packages/${name}/package.json`);
    if (milestone === "5") {
      expect(finding.aiHandoff).toContain("Node.js >= 22.12");
    }
  }
});

test.each(["typescript", "vitest"])(
  "a child-only %s dependency without root manifest/scripts passes the gate",
  async (name) => {
    const findings = await analyze({
      "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
      "packages/app/package.json": manifest({ [name]: name === "typescript" ? "5.8.3" : "4.0.0" }),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.location.path).toBe("packages/app/package.json");
  },
);

test.each([
  { name: "typescript", spec: "^5.1.0", milestone: undefined },
  { name: "typescript", spec: "~5.1.0", milestone: "5.2" },
  { name: "typescript", spec: "<5.5.0 >=5.0.0", milestone: "5.5" },
  { name: "typescript", spec: "<5.5.0 >=4.0.0", milestone: undefined },
  { name: "typescript", spec: "npm:@typescript/typescript6@6.0.0", milestone: undefined },
  { name: "vitest", spec: "<4.0.0 >=3.0.0", milestone: "Vitest 4" },
  { name: "vitest", spec: "<5.0.0 >=3.0.0", milestone: undefined },
  { name: "vitest", spec: "npm:@voidzero-dev/vite-plus-test@0.1.16", milestone: undefined },
  { name: "vitest", spec: "catalog:", milestone: undefined },
])("range/unknown policy: %j", async ({ name, spec, milestone }) => {
  const findings = await analyze({
    "package.json": manifest({}, { workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest({ [name]: spec }),
  });
  expect(findings).toHaveLength(milestone ? 1 : 0);
  if (milestone) {
    expect(findings[0]?.message).toContain(`${milestone} speed milestone`);
  }
});

test("pnpm importers resolve catalogs and ranges without borrowing root locked versions", async () => {
  const findings = await analyze({
    "package.json": manifest({ typescript: "5.9.3", vitest: "5.0.0" }),
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
    "packages/app/package.json": manifest({ typescript: "^5.0.0", vitest: "catalog:" }),
    "packages/missing/package.json": manifest({ typescript: "^5.0.0", vitest: "catalog:" }),
    "pnpm-lock.yaml": `lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      typescript: {specifier: 5.9.3, version: 5.9.3}
      vitest: {specifier: 5.0.0, version: 5.0.0}
  packages/app:
    devDependencies:
      typescript: {specifier: ^5.0.0, version: 5.8.3}
      vitest: {specifier: 'catalog:', version: 4.1.0(vite@7.0.0)}
`,
  });
  expect(findings).toHaveLength(2);
  expect(findings.every((f) => f.location.path === "packages/app/package.json")).toBe(true);
  expect(findings.find((f) => f.ruleId === tsId)?.message).toContain("5.8.3");
  expect(findings.find((f) => f.ruleId === vitestId)?.message).toContain("4.1.0");
});

test("fixtures/exclusions and malformed sibling manifests do not broaden or suppress findings", async () => {
  const child = manifest({ typescript: "5.8.3", vitest: "4.0.0" });
  const findings = await analyze({
    "package.json": manifest({}, { workspaces: ["**", "!packages/excluded"] }),
    "packages/app/package.json": child,
    "packages/excluded/package.json": child,
    "packages/broken/package.json": "{",
    "test/fixtures/example/package.json": child,
    "dist/app/package.json": child,
  });
  expect(findings).toHaveLength(2);
  expect(findings.every((f) => f.location.path === "packages/app/package.json")).toBe(true);
});
