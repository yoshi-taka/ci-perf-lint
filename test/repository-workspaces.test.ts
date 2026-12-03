import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test } from "bun:test";
import { RepositoryScanContext } from "../src/repository-scan-context.ts";
import { createPackageReferences } from "../src/repository-diagnostics/source-package-references.ts";
import { createTempDirTracker } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(async () => tempDirs.cleanup());

async function write(repoRoot: string, file: string, text: string): Promise<void> {
  const filename = path.join(repoRoot, file);
  await mkdir(path.dirname(filename), { recursive: true });
  await writeFile(filename, text);
}

async function setup(workspaces?: unknown): Promise<RepositoryScanContext> {
  const root = await tempDirs.create("actions-perf-workspaces-");
  await write(root, "package.json", JSON.stringify({ name: "root", workspaces }));
  return new RepositoryScanContext(root, []);
}

test("does not infer undeclared packages and leaves root loading unchanged", async () => {
  const context = await setup();
  await write(context.repoRoot, "packages/app/package.json", "{}");
  expect(await context.workspacePackageJsonPaths()).toEqual(["package.json"]);
  expect((await context.loadPackageJson()).value?.name).toBe("root");
  expect(context.warnings).toEqual([]);
});

test.each(
  [["packages/*", "apps/**"], { packages: ["packages/*", "apps/**"] }].map((workspaces) => ({
    workspaces,
  })),
)("supports package.json workspace declarations: %j", async ({ workspaces }) => {
  const context = await setup(workspaces);
  for (const file of [
    "packages/z/package.json",
    "packages/a/package.json",
    "apps/web/client/package.json",
    "packages/a/nested/package.json",
    "other/package.json",
  ]) {
    await write(context.repoRoot, file, "{}");
  }
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "apps/web/client/package.json",
    "packages/a/package.json",
    "packages/z/package.json",
  ]);
  expect(context.warnings).toEqual([]);
});

test("combines pnpm declarations, deduplicates overlaps and applies exclusions", async () => {
  const context = await setup(["./packages/*/", "packages/a"]);
  await write(
    context.repoRoot,
    "pnpm-workspace.yaml",
    "packages:\n  - apps/**\n  - packages/*\n  - '!packages/excluded'\n",
  );
  for (const directory of ["packages/a", "packages/excluded", "apps/web", "unrelated"]) {
    await write(context.repoRoot, `${directory}/package.json`, "{}");
  }
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "apps/web/package.json",
    "packages/a/package.json",
  ]);
});

test("discovers pnpm workspaces without a root manifest", async () => {
  const root = await tempDirs.create("actions-perf-pnpm-workspaces-");
  await write(root, "pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  await write(root, "packages/app/package.json", "{}");
  const context = new RepositoryScanContext(root, []);
  expect(await context.workspacePackageJsonPaths()).toEqual(["packages/app/package.json"]);
});

test("excludes fixtures, dependencies and generated output even under broad declarations", async () => {
  const context = await setup(["**"]);
  for (const directory of [
    "packages/app",
    "test/fixtures/example",
    "packages/app/__fixtures__/sample",
    "packages/app/node_modules/dependency",
    "vendor/dependency",
    "dist/app",
    "build/app",
    "coverage/app",
    ".next/app",
    "generated/app",
    "__generated__/app",
    "out/app",
    ".output/app",
    ".cache/app",
    ".yarn/app",
    ".pnpm/app",
  ]) {
    await write(context.repoRoot, `${directory}/package.json`, "{}");
  }
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "packages/app/package.json",
  ]);
});

test.each(
  [
    "packages/*",
    { packages: "packages/*" },
    ["packages/*", 42],
    ["../outside/*"],
    ["/absolute/*"],
    ["C:/outside/*"],
    [""],
    ["!"],
    Array.from({ length: 513 }, () => "packages/*"),
  ].map((workspaces) => ({ workspaces })),
)("unsupported declarations retain root and warn: %j", async ({ workspaces }) => {
  const context = await setup(workspaces);
  await write(context.repoRoot, "packages/app/package.json", "{}");
  expect(await context.workspacePackageJsonPaths()).toEqual(["package.json"]);
  expect(context.warnings).toHaveLength(1);
});

test.each(["packages: [", "packages: wrong", "packages:\n  - packages/*\n  - 5\n"])(
  "invalid pnpm declarations do not silently broaden discovery: %s",
  async (yaml) => {
    const context = await setup(["packages/*"]);
    await write(context.repoRoot, "packages/app/package.json", "{}");
    await write(context.repoRoot, "pnpm-workspace.yaml", yaml);
    expect(await context.workspacePackageJsonPaths()).toEqual(["package.json"]);
    expect(context.warnings).toHaveLength(1);
  },
);

test("allows pnpm settings without a packages list", async () => {
  const context = await setup(["packages/*"]);
  await write(context.repoRoot, "pnpm-workspace.yaml", "onlyBuiltDependencies: []\n");
  await write(context.repoRoot, "packages/app/package.json", "{}");
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "packages/app/package.json",
  ]);
  expect(context.warnings).toEqual([]);
});

test("enumeration does not parse child manifests or merge dependencies", async () => {
  const context = await setup(["packages/*"]);
  await write(context.repoRoot, "packages/broken/package.json", "{");
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "packages/broken/package.json",
  ]);
  expect(await context.loadDependencyIndex()).toEqual(new Set());
  expect(context.warnings).toEqual([]);
});

test("source references reuse workspace discovery without promoting fixtures to workspaces", async () => {
  const context = await setup(["**"]);
  for (const [directory, name] of [
    ["packages/app", "app"],
    ["test/fixtures/example", "fixture"],
  ]) {
    await write(
      context.repoRoot,
      `${directory}/package.json`,
      JSON.stringify({ name, exports: "./index.ts" }),
    );
    await write(context.repoRoot, `${directory}/index.ts`, "export const value = 1;");
  }
  const inventory = new Set(await context.walkFiles());
  const resolve = await createPackageReferences(
    context,
    inventory,
    new Set(["packages/app/index.ts", "test/fixtures/example/index.ts"]),
  );
  expect(resolve("src/main.ts", "app")).toBe("file:packages/app/index.ts");
  expect(resolve("src/main.ts", "fixture")).toBeUndefined();
});

test("does not follow workspace symlinks outside the repository", async () => {
  const context = await setup(["packages/*"]);
  const outside = await tempDirs.create("actions-perf-workspace-outside-");
  await write(outside, "package.json", "{}");
  await mkdir(path.join(context.repoRoot, "packages", "linked-file"), { recursive: true });
  await symlink(outside, path.join(context.repoRoot, "packages", "linked-dir"));
  await symlink(
    path.join(outside, "package.json"),
    path.join(context.repoRoot, "packages", "linked-file", "package.json"),
  );
  expect(await context.workspacePackageJsonPaths()).toEqual(["package.json"]);
});

test("caches discovery per scan and resets it with clearCaches", async () => {
  const context = await setup(["packages/*"]);
  await write(context.repoRoot, "packages/a/package.json", "{}");
  const first = context.workspacePackageJsonPaths();
  expect(context.workspacePackageJsonPaths()).toBe(first);
  expect(await first).toEqual(["package.json", "packages/a/package.json"]);
  await write(context.repoRoot, "packages/b/package.json", "{}");
  expect(await context.workspacePackageJsonPaths()).toBe(await first);
  context.clearCaches();
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "packages/a/package.json",
    "packages/b/package.json",
  ]);
});

test.each(["!**/test/**", "!/test/"])(
  "pnpm exclusion %s covers the directory itself",
  async (exclude) => {
    const context = await setup();
    await write(
      context.repoRoot,
      "pnpm-workspace.yaml",
      `packages:\n  - packages/**\n  - '${exclude}'\n`,
    );
    for (const directory of ["packages/app", "packages/test", "packages/test/nested"]) {
      await write(context.repoRoot, `${directory}/package.json`, "{}");
    }
    expect(await context.workspacePackageJsonPaths()).toEqual([
      "package.json",
      "packages/app/package.json",
    ]);
  },
);

test("brace alternatives do not discard independent workspace declarations", async () => {
  const context = await setup(["packages/{a,b}", "apps/*"]);
  for (const directory of ["packages/a", "packages/b", "packages/c", "apps/web"]) {
    await write(context.repoRoot, `${directory}/package.json`, "{}");
  }
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "apps/web/package.json",
    "packages/a/package.json",
    "packages/b/package.json",
  ]);
  expect(context.warnings).toEqual([]);
});

test("explicit workspace prefixes do not discard packages solely by their directory names", async () => {
  const context = await setup(["packages/**"]);
  for (const directory of ["packages/out", "packages/generated", "packages/fixtures"]) {
    await write(context.repoRoot, `${directory}/package.json`, "{}");
  }
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "packages/fixtures/package.json",
    "packages/generated/package.json",
    "packages/out/package.json",
  ]);
});

test("follows internal workspace links without walking cycles", async () => {
  const context = await setup(["packages/**"]);
  await write(context.repoRoot, "actual/app/package.json", "{}");
  await mkdir(path.join(context.repoRoot, "packages"));
  await symlink("../actual/app", path.join(context.repoRoot, "packages/app"));
  await symlink(".", path.join(context.repoRoot, "actual/app/loop"));
  expect(await context.workspacePackageJsonPaths()).toEqual([
    "package.json",
    "packages/app/package.json",
  ]);
});
