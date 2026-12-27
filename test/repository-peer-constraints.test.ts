import { afterEach, expect, test } from "bun:test";
import { loadLockfile, peerRangeBlocksMinor } from "../src/repository-dependency-versions.ts";
import { RepositoryScanContext } from "../src/repository-scan-context.ts";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());
const ruleId = "prefer-typescript-5-performance-milestone";
const compiler = "@angular/compiler-cli";

test.each([
  [">=5.8 <5.9", true],
  ["<5.9 >=5.8", true],
  ["~5.8.0", true],
  ["5.8.3", true],
  [">=5.8 <5.9 || >=6 <7", true],
  ["^5.8.0", false],
  [">=5.8 <5.9 || >=5.9.1 <6", false],
  [">=5.8 <=5.9.0", false],
  [">=5.8 <=5.8", true],
  [">5.8 <5.9", undefined],
  [">5 <5.9", undefined],
  ["<=5", false],
  ["<5.10", false],
  [">=5.8", false],
  ["*", false],
  [">=5.8 <5.9 || *", false],
  [">=5.8 <5.9 || unknown", undefined],
  ["^4.0.0", undefined],
  ["", undefined],
  ["5.8 - 5.9", undefined],
  [">=5.8.0-beta <5.9", undefined],
])("peer range %s blocks the whole 5.9 minor: %s", (range, expected) => {
  expect(peerRangeBlocksMinor(range, "5.8.3", [5, 9])).toBe(expected);
});

function filesFor(
  kind: "npm2" | "npm3" | "pnpm" | "pnpm13",
  options: {
    range?: string;
    version?: string;
    spec?: string;
    peerOnly?: boolean;
    peerBelowOnly?: boolean;
    specifierOnly?: boolean;
  } = {},
): Record<string, string> {
  const {
    range = ">=5.8 <5.9",
    version = "20.0.0",
    spec = "20.0.0",
    peerOnly = false,
    peerBelowOnly = false,
    specifierOnly = false,
  } = options;
  const child = {
    devDependencies: { typescript: "5.8.3", ...(!peerOnly ? { [compiler]: spec } : {}) },
    ...(peerOnly ? { peerDependencies: { [compiler]: spec } } : {}),
  };
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": JSON.stringify(child, null, 2),
  };
  if (kind === "pnpm") {
    files["pnpm-lock.yaml"] = `lockfileVersion: '9.0'
importers:
  packages/app:
    devDependencies:
      typescript: {specifier: 5.8.3, version: 5.8.3}
      '${compiler}': {specifier: '${spec}', version: '${version}(typescript@5.8.3)'}
packages:
  '${compiler}@${version}':
    peerDependencies:
      typescript: '${range}'
`;
  } else if (kind === "pnpm13") {
    files["pnpm-lock.yaml"] = `---
lockfileVersion: '9.0'
importers:
  .:
    packageManagerDependencies:
      pnpm:
        specifier: 13.0.0
        version: 13.0.0
---
{
\tlockfileVersion: '13.0',
\tprojects: {
\t\t'packages/app': {
\t\t\tdevDependencies: {
\t\t\t\ttypescript: 5.8.3,
\t\t\t\t'${compiler}': ${
      specifierOnly
        ? `{
\t\t\t\t\tspecifier: '${spec}',
\t\t\t\t\twith: {
\t\t\t\t\t\tpeer: '1.0.0',
\t\t\t\t\t},
\t\t\t\t}`
        : `{
\t\t\t\t\tspecifier: '${spec}',
\t\t\t\t\tversion: '${version}',
\t\t\t\t}`
    },
\t\t\t},
\t\t},
\t},
\tpackages: {
\t\t'${compiler}@${version}': {
\t\t\tintegrity: 'sha512-example',
\t\t\tpeerDependencies: {
\t\t\t\ttypescript: ${
      peerBelowOnly
        ? `{
\t\t\t\t\tversion: 5.8.3,
\t\t\t\t\tbelow: true,
\t\t\t\t}`
        : `{
\t\t\t\t\tspecifier: '${range}',
\t\t\t\t\tversion: 5.8.3,
\t\t\t\t}`
    },
\t\t\t},
\t\t},
\t},
}
`;
  } else {
    files["package-lock.json"] = JSON.stringify({
      lockfileVersion: kind === "npm2" ? 2 : 3,
      packages: {
        "": {},
        "packages/app": child,
        "node_modules/typescript": { version: "5.8.3" },
        [`node_modules/${compiler}`]: { version, peerDependencies: { typescript: range } },
      },
    });
  }
  return files;
}

async function analyze(files: Record<string, string>) {
  const root = await dirs.create("apl-peer-constraints-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 1000,
    mode: "strict",
  });
  return report.findings.filter((f) => f.ruleId === ruleId);
}

test.each(["npm2", "npm3", "pnpm", "pnpm13"] as const)(
  "%s peers change standalone advice to a coordinated update",
  async (kind) => {
    const findings = await analyze(filesFor(kind));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.suggestion).toContain("Do not upgrade TypeScript alone");
    expect(findings[0]?.suggestion).toContain(`${compiler}@20.0.0`);
    expect(findings[0]?.suggestion).toContain(">=5.8 <5.9");
    expect(findings[0]?.aiHandoff).toContain("packages/app/package.json");
    expect(findings[0]?.aiHandoff).toContain("preserve its target");
    expect(findings[0]?.why).toContain("exclude the entire 5.9.x");
    expect(findings[0]?.severity).toBe("warning");
  },
);

test.each(["npm3", "pnpm", "pnpm13"] as const)(
  "%s unknown, permissive or inconsistent peers retain ordinary advice",
  async (kind) => {
    for (const options of [
      { range: "^5.8.0" },
      { range: ">=5.8 <5.9 || >=5.9.1 <6" },
      { range: "^4.0.0" },
      { range: "unknown" },
      { spec: "20.0.0", version: "21.0.0" },
      { spec: "github:angular/compiler-cli#20.0.0" },
      { spec: "npm:another-compiler@20.0.0" },
      { peerOnly: true },
    ]) {
      const findings = await analyze(filesFor(kind, options));
      expect(findings).toHaveLength(1);
      expect(findings[0]?.suggestion).not.toContain("Do not upgrade TypeScript alone");
    }
  },
);

test("npm selects the child's nearest install rather than root peer metadata", async () => {
  const files = filesFor("npm3");
  const lock = JSON.parse(files["package-lock.json"]!);
  lock.packages[`packages/app/node_modules/${compiler}`] = {
    version: "20.0.0",
    peerDependencies: { typescript: "^5.8.0" },
  };
  files["package-lock.json"] = JSON.stringify(lock);
  const findings = await analyze(files);
  expect(findings[0]?.suggestion).not.toContain("Do not upgrade TypeScript alone");
});

test("pnpm v13 exact specifier with peer bindings and no version constrains upgrades", async () => {
  const findings = await analyze(filesFor("pnpm13", { specifierOnly: true }));
  expect(findings).toHaveLength(1);
  expect(findings[0]?.suggestion).toContain("Do not upgrade TypeScript alone");
  expect(findings[0]?.suggestion).toContain(">=5.8 <5.9");
});

test("pnpm v13 resolved-only peers do not constrain an upgrade", async () => {
  const findings = await analyze(filesFor("pnpm13", { peerBelowOnly: true }));
  expect(findings).toHaveLength(1);
  expect(findings[0]?.suggestion).not.toContain("Do not upgrade TypeScript alone");
});

test("a second lockfile cannot lend contradictory peer metadata", async () => {
  const files = {
    ...filesFor("pnpm"),
    ...filesFor("npm3", { range: "^5.8.0" }),
  };
  const findings = await analyze(files);
  expect(findings[0]?.suggestion).not.toContain("Do not upgrade TypeScript alone");
});

test("missing importer evidence cannot borrow another pnpm package version", async () => {
  const files = filesFor("pnpm");
  files["pnpm-lock.yaml"] = files["pnpm-lock.yaml"]!.replace("packages/app:", "packages/sibling:");
  const findings = await analyze(files);
  expect(findings[0]?.suggestion).not.toContain("Do not upgrade TypeScript alone");
});

test.each(["dependencies", "optionalDependencies"])(
  "installed direct %s can establish a peer constraint",
  async (section) => {
    const files = filesFor("npm3");
    const child = {
      devDependencies: { typescript: "5.8.3" },
      [section]: { [compiler]: "20.0.0" },
    };
    files["packages/app/package.json"] = JSON.stringify(child);
    const lock = JSON.parse(files["package-lock.json"]!);
    lock.packages["packages/app"] = child;
    files["package-lock.json"] = JSON.stringify(lock);
    const findings = await analyze(files);
    expect(findings[0]?.suggestion).toContain("Do not upgrade TypeScript alone");
  },
);

test("a package's own TypeScript peer range is a consumer contract, not tooling evidence", async () => {
  const files = filesFor("npm3");
  files["packages/app/package.json"] = JSON.stringify({
    devDependencies: { typescript: "5.8.3" },
    peerDependencies: { typescript: ">=5.8 <5.9" },
  });
  const findings = await analyze(files);
  expect(findings[0]?.suggestion).not.toContain("Do not upgrade TypeScript alone");
});

test.each(["npm3", "pnpm"] as const)(
  "%s root and sibling declarations cannot constrain a child",
  async (kind) => {
    const files = filesFor(kind);
    files["package.json"] = JSON.stringify({
      workspaces: ["packages/*"],
      devDependencies: { [compiler]: "20.0.0" },
    });
    files["packages/app/package.json"] = JSON.stringify({
      devDependencies: { typescript: "5.8.3" },
    });
    files["packages/sibling/package.json"] = JSON.stringify({
      devDependencies: { [compiler]: "20.0.0" },
    });
    const findings = await analyze(files);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.suggestion).not.toContain("Do not upgrade TypeScript alone");
  },
);

test.each(["{broken", '{"lockfileVersion":1}', '{"lockfileVersion":99}'])(
  "malformed/unsupported npm lock does not certify a peer constraint: %s",
  async (lock) => {
    const files = filesFor("npm3");
    files["package-lock.json"] = lock;
    const findings = await analyze(files);
    expect(findings[0]?.suggestion).not.toContain("Do not upgrade TypeScript alone");
  },
);

test("shared lockfile snapshot is reused across dependency and peer readers", async () => {
  const root = await dirs.create("apl-peer-shared-lock-");
  await writeRepositoryFiles(root, {
    "pnpm-lock.yaml": "lockfileVersion: '9.0'\npackages: {}\n",
  });
  const context = new RepositoryScanContext(root, []);
  const first = await loadLockfile(context, "pnpm-lock.yaml");
  const second = await loadLockfile(context, "pnpm-lock.yaml");
  expect(first?.snapshot).toBeDefined();
  expect(second).toBe(first);
});
