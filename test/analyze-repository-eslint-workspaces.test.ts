import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(async () => dirs.cleanup());

function manifest(version?: string, command = "eslint .", extra: Record<string, unknown> = {}) {
  return JSON.stringify(
    {
      ...extra,
      ...(version ? { devDependencies: { eslint: version } } : {}),
      scripts: { lint: command },
    },
    null,
    2,
  );
}

async function analyze(files: Record<string, string>) {
  const root = await dirs.create("apl-eslint-workspaces-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((finding) => finding.ruleId === "prefer-eslint-concurrency");
}

test.each(["9.20.0", "9.40.0"])(
  "root %s and different child versions stay independent",
  async (rootVersion) => {
    const findings = await analyze({
      "package.json": manifest(rootVersion, "eslint .", { workspaces: ["packages/*"] }),
      "packages/old/package.json": manifest("9.20.0"),
      "packages/new/package.json": manifest("9.40.0"),
      "packages/legacy/package.json": manifest("8.57.1"),
      "packages/unknown/package.json": manifest(),
      "packages/already/package.json": manifest("9.40.0", "eslint . --concurrency=auto"),
    });
    expect(findings).toHaveLength(3);
    const old = findings.find((f) => f.location.path === "packages/old/package.json")!;
    const current = findings.find((f) => f.location.path === "packages/new/package.json")!;
    expect(old.message).toContain("pins eslint 9.20.0");
    expect(old.message).toContain("below the release");
    expect(current.message).toContain("without multithread");
    expect(current.aiHandoff).toContain("version evidence is 9.40.0");
    expect(current.severity).toBe("warning");
    expect(findings.every((f) => !f.location.path.includes("unknown"))).toBe(true);
  },
);

test("child-only ESLint dependency without scripts passes the linting gate", async () => {
  const findings = await analyze({
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
    "packages/app/package.json": JSON.stringify({ devDependencies: { eslint: "9.20.0" } }),
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.location.path).toBe("packages/app/package.json");
  expect(findings[0]?.message).toContain("9.20.0");
});

test.each(["9.20.0", "9.40.0"])(
  "peer-only packages do not inherit root ESLint %s",
  async (version) => {
    const findings = await analyze({
      "package.json": manifest(version, "eslint . --concurrency=auto", {
        workspaces: ["packages/*"],
      }),
      "packages/plugin/package.json": JSON.stringify({
        peerDependencies: { eslint: ">=9" },
        scripts: { lint: "eslint ." },
      }),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { devDependencies: { eslint: version } },
          "packages/plugin": { peerDependencies: { eslint: ">=9" } },
          "node_modules/eslint": { version },
        },
      }),
    });
    expect(findings.every((finding) => finding.location.path === "package.json")).toBe(true);
  },
);

test.each([
  "ESLINT_USE_FLAT_CONFIG=false eslint .",
  'env ESLINT_USE_FLAT_CONFIG="false" eslint .',
  "cross-env ESLINT_USE_FLAT_CONFIG=false eslint .",
  "export ESLINT_USE_FLAT_CONFIG=false; eslint .",
])("legacy config script is not a concurrency candidate: %s", async (command) => {
  for (const version of ["9.20.0", "9.40.0"]) {
    expect(await analyze({ "package.json": manifest(version, command) })).toHaveLength(0);
  }
});

test.each(["scripts", "overrides", "resolutions"])(
  "dependency locations ignore earlier %s keys",
  async (section) => {
    const text = JSON.stringify(
      {
        [section]: { eslint: "earlier" },
        devDependencies: { eslint: "9.20.0" },
      },
      null,
      2,
    );
    const findings = await analyze({ "package.json": text });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.location.line).toBe(
      text.split("\n").findIndex((line) => line.includes('"eslint": "9.20.0"')) + 1,
    );
  },
);

test("script locations ignore earlier dependency keys and include the manifest path", async () => {
  const text = JSON.stringify(
    {
      devDependencies: { eslint: "9.40.0" },
      scripts: { eslint: "eslint ." },
    },
    null,
    2,
  );
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": text,
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("packages/app/package.json");
  expect(findings[0]?.location.line).toBe(
    text.split("\n").findIndex((line) => line.includes('"eslint": "eslint ."')) + 1,
  );
});

test.each(["workflow", "job", "step", "command"])(
  "workflow legacy configuration at %s scope suppresses concurrency advice",
  async (scope) => {
    const findings = await analyze({
      "package.json": manifest("9.40.0", "eslint . --concurrency=auto"),
      ".github/workflows/lint.yml": `name: lint
on: push
${scope === "workflow" ? "env:\n  ESLINT_USE_FLAT_CONFIG: 'false'" : ""}
jobs:
  lint:
    runs-on: ubuntu-latest
${scope === "job" ? "    env:\n      ESLINT_USE_FLAT_CONFIG: 'false'" : ""}
    steps:
      - run: ${scope === "command" ? "ESLINT_USE_FLAT_CONFIG=false " : ""}npx eslint .
${scope === "step" ? "        env:\n          ESLINT_USE_FLAT_CONFIG: 'false'" : ""}
`,
    });
    expect(findings).toHaveLength(0);
  },
);

test.each([
  { spec: "<9.34.0 >=9.0.0", finding: true },
  { spec: "<9.34.0 >=8.0.0", finding: false },
  { spec: "^9.26.0", finding: false },
  { spec: "~9.26.0", finding: true },
  { spec: "<10.0.0 >=9.34.0", finding: true },
])("range-wide evidence is independent of comparator order: %j", async ({ spec, finding }) => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest(spec),
  });
  expect(findings).toHaveLength(finding ? 1 : 0);
});

test.each(["^9.26.0", "catalog:", "npm:other@9.40.0", "file:../eslint", "latest"])(
  "unknown/spanning child version %s cannot borrow the root pin",
  async (spec) => {
    const findings = await analyze({
      "package.json": manifest("9.40.0", "eslint . --concurrency=auto", {
        workspaces: ["packages/*"],
      }),
      "packages/app/package.json": manifest(spec),
    });
    expect(findings).toHaveLength(0);
  },
);

test("npm uses nearest workspace node_modules rather than the hoisted root version", async () => {
  const findings = await analyze({
    "package.json": manifest("9.40.0", "eslint . --concurrency=auto", {
      workspaces: ["packages/*"],
    }),
    "packages/old/package.json": manifest("^9.20.0"),
    "packages/new/package.json": manifest("^9.20.0"),
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { devDependencies: { eslint: "9.40.0" } },
        "packages/old": { devDependencies: { eslint: "^9.20.0" } },
        "packages/new": { devDependencies: { eslint: "^9.20.0" } },
        "node_modules/eslint": { version: "9.40.0" },
        "packages/old/node_modules/eslint": { version: "9.20.0" },
      },
    }),
  });
  expect(findings).toHaveLength(2);
  expect(findings.find((f) => f.location.path.includes("/old/"))?.message).toContain(
    "pins eslint 9.20.0",
  );
  expect(findings.find((f) => f.location.path.includes("/new/"))?.aiHandoff).toContain(
    "version evidence is 9.40.0",
  );
});

test("pnpm selects the exact child importer, including catalog and peer suffix versions", async () => {
  const findings = await analyze({
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
    "packages/old/package.json": manifest("catalog:"),
    "packages/new/package.json": manifest("^9.20.0"),
    "packages/unknown/package.json": manifest("^9.20.0"),
    "pnpm-lock.yaml": `lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      eslint: {specifier: ^9.20.0, version: 9.40.0}
  packages/old:
    devDependencies:
      eslint: {specifier: 'catalog:', version: 9.20.0}
  packages/new:
    devDependencies:
      eslint: {specifier: ^9.20.0, version: 9.40.0(jiti@2.4.0)}
`,
  });
  expect(findings).toHaveLength(2);
  expect(findings.find((f) => f.location.path.includes("/old/"))?.message).toContain("9.20.0");
  expect(findings.find((f) => f.location.path.includes("/new/"))?.aiHandoff).toContain("9.40.0");
});

test.each([
  '# yarn lockfile v1\n\neslint@^9.20.0:\n  version "9.40.0"\n',
  '__metadata:\n  version: 8\n"eslint@npm:^9.20.0":\n  version: 9.40.0\n  resolution: "eslint@npm:9.40.0"\n',
])("Yarn resolves the child's selector rather than a root declaration", async (lockfile) => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: { packages: ["packages/*"] } }),
    "packages/app/package.json": manifest("^9.20.0"),
    "yarn.lock": lockfile,
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.aiHandoff).toContain("version evidence is 9.40.0");
});

test.each([false, true])(
  "Bun only supplies unambiguous child lock evidence (ambiguous=%s)",
  async (ambiguous) => {
    const findings = await analyze({
      "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
      "packages/app/package.json": manifest("^9.20.0"),
      "bun.lock": JSON.stringify({
        lockfileVersion: 1,
        workspaces: { "packages/app": { name: "app", devDependencies: { eslint: "^9.20.0" } } },
        packages: {
          eslint: ["eslint@9.40.0"],
          ...(ambiguous ? { "other/eslint": ["eslint@9.20.0"] } : {}),
        },
      }),
    });
    expect(findings).toHaveLength(ambiguous ? 0 : 1);
  },
);

test("unsupported command scope/version and printed examples do not reuse manifest evidence", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": JSON.stringify({
      devDependencies: { eslint: "9.40.0" },
      scripts: {
        cwd: "cd ../old && eslint .",
        prefix: "pnpm -C ../old exec eslint .",
        workspace: "npm exec -w old -- eslint .",
        pinned: "npx eslint@8 .",
        display: 'echo "eslint ."',
        explicit: "eslint . --concurrency=off",
        safe: "eslint .",
        native: "eslint --flag unstable_native_nodejs_ts_config",
      },
    }),
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain('"safe"');
  expect(findings[0]?.message).not.toContain('"pinned"');
  expect(findings[0]?.message).not.toContain('"workspace"');
  expect(findings[0]?.message).toContain('"native"');
});

test("fixtures, output and excluded packages remain outside the workspace audit", async () => {
  const child = manifest("9.40.0");
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["**", "!packages/excluded"] }),
    "packages/app/package.json": child,
    "packages/excluded/package.json": child,
    "test/fixtures/example/package.json": child,
    "dist/app/package.json": child,
  });
  expect(findings.map((f) => f.location.path)).toEqual(["packages/app/package.json"]);
});

test.each([
  {
    spec: "catalog:",
    version: "9.38.0",
    upgrade: false,
    command: "eslint --flag unstable_native_nodejs_ts_config",
  },
  {
    spec: "^9",
    version: "9.26.0",
    upgrade: true,
    command: "eslint . --cache --cache-location .eslintcache",
  },
])(
  "real t3/shadcn importer shapes select the right advice: %j",
  async ({ spec, version, upgrade, command }) => {
    const findings = await analyze({
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
      "apps/web/package.json": manifest(spec, command),
      "pnpm-lock.yaml": `lockfileVersion: '9.0'
importers:
  apps/web:
    devDependencies:
      eslint:
        specifier: '${spec}'
        version: ${version}
`,
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message.includes("below the release")).toBe(upgrade);
    expect(findings[0]?.aiHandoff).toContain(
      upgrade ? "at least 9.34" : `version evidence is ${version}`,
    );
  },
);
