import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
const ruleId = "prefer-node-run-over-npm-run";
afterEach(async () => dirs.cleanup());

function manifest(scripts: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...extra, scripts }, null, 2);
}

async function analyze(files: Record<string, string>) {
  const root = await dirs.create("apl-node-run-workspaces-");
  await writeRepositoryFiles(root, files);
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 1000,
    mode: "strict",
  });
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

test.each([
  { workspaces: ["packages/*"] },
  { workspaces: { packages: ["packages/*"] }, packageManager: "yarn@4.0.0" },
  { workspaces: ["packages/*"], packageManager: "bun@1.4.5" },
])("child-only scripts pass the collector gate: %j", async (extra) => {
  const child = manifest({ check: "npm run lint -- --fix", lint: "eslint ." });
  const findings = await analyze({
    "package.json": JSON.stringify(extra),
    "packages/app/package.json": child,
    "packages/unrelated/package.json": manifest({ check: "pnpm run lint", lint: "eslint ." }),
    "examples/undeclared/package.json": child,
    "test/fixtures/package.json": child,
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.location.path).toBe("packages/app/package.json");
  expect(findings[0]?.location.line).toBe(3);
  expect(findings[0]?.aiHandoff).toContain("Review packages/app/package.json");
  expect(findings[0]?.aiHandoff).toContain("node --run lint -- --fix");
});

test("pnpm child-only scripts pass both gates without a root manifest", async () => {
  const findings = await analyze({
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n  - '!packages/excluded'\n",
    "packages/app/package.json": manifest({ check: "npm run lint", lint: "eslint ." }),
    "packages/excluded/package.json": manifest({ check: "npm run lint", lint: "eslint ." }),
  });
  expect(findings.map((finding) => finding.location.path)).toEqual(["packages/app/package.json"]);
});

test("lifecycle hooks veto only their target and npm environment evidence stays package-local", async () => {
  const findings = await analyze({
    "package.json": manifest(
      {
        check: "npm run lint",
        lint: "eslint .",
        prelint: "echo root-only-hook",
        rootEnv: "echo $npm_package_version",
        safe: "npm run test",
        test: "echo test",
      },
      { workspaces: ["packages/*"] },
    ),
    "packages/a/package.json": manifest({
      check: "npm run lint",
      lint: "eslint .",
      postlint: "echo child-only-hook",
      childEnv: "echo $npm_lifecycle_event",
      safe: "npm run test",
      test: "echo test",
    }),
    "packages/b/package.json": manifest({ check: "npm run lint", lint: "eslint ." }),
  });
  const root = findings.find((finding) => finding.location.path === "package.json")!;
  const a = findings.find((finding) => finding.location.path === "packages/a/package.json")!;
  const b = findings.find((finding) => finding.location.path === "packages/b/package.json")!;
  expect(findings).toHaveLength(3);
  expect(root.message).toContain('script "safe"');
  expect(root.aiHandoff).not.toContain("lifecycle hooks");
  expect(root.aiHandoff).toContain('"rootEnv"');
  expect(root.aiHandoff).not.toContain('"childEnv"');
  expect(root.aiHandoff).not.toContain("lifecycle hooks postlint");
  expect(a.message).toContain('script "safe"');
  expect(a.aiHandoff).not.toContain("lifecycle hooks");
  expect(a.aiHandoff).toContain('"childEnv"');
  expect(a.aiHandoff).not.toContain('"rootEnv"');
  expect(a.aiHandoff).not.toContain("lifecycle hooks prelint");
  expect(b.aiHandoff).toContain("Package scan found no visible");
  expect(b.aiHandoff).not.toContain('"rootEnv"');
  expect(b.aiHandoff).not.toContain('"childEnv"');
});

test("npmrc evidence includes ancestors and local files, never sibling files or secret values", async () => {
  const findings = await analyze({
    "package.json": manifest(
      { check: "npm run lint", lint: "eslint ." },
      { workspaces: ["packages/*"] },
    ),
    ".npmrc": "registry=https://private.example.invalid/SECRET\n",
    "packages/.npmrc": "node-options=--some-option\n",
    "packages/a/.npmrc": "script-shell=/private/SECRET/shell\n",
    "packages/a/package.json": manifest({ check: "npm run lint", lint: "eslint ." }),
    "packages/b/.npmrc": "ignore-scripts=true\n",
    "packages/b/package.json": manifest({ check: "npm run lint", lint: "eslint ." }),
    "examples/.npmrc": "node-options=SECRET\n",
  });
  const root = findings.find((finding) => finding.location.path === "package.json")!;
  const a = findings.find((finding) => finding.location.path === "packages/a/package.json")!;
  const b = findings.find((finding) => finding.location.path === "packages/b/package.json")!;
  expect(root.aiHandoff).toContain("`registry`");
  expect(root.aiHandoff).not.toContain("`node-options`");
  expect(a.aiHandoff).toContain("`registry`");
  expect(a.aiHandoff).toContain("`node-options`");
  expect(a.aiHandoff).toContain("`script-shell`");
  expect(a.aiHandoff).toContain("`packages/a/.npmrc`");
  expect(a.aiHandoff).not.toContain("`ignore-scripts`");
  expect(a.aiHandoff).not.toContain("`packages/b/.npmrc`");
  expect(b.aiHandoff).toContain("`ignore-scripts`");
  expect(b.aiHandoff).not.toContain("`script-shell`");
  expect(findings.every((finding) => !finding.aiHandoff.includes("SECRET"))).toBe(true);
  expect(findings.every((finding) => !finding.aiHandoff.includes("examples/.npmrc"))).toBe(true);
});

test("missing local script targets cannot be mistaken for an ancestor's script", async () => {
  const findings = await analyze({
    "package.json": manifest({ lint: "eslint ." }, { workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest({ check: "npm run lint" }),
  });
  expect(findings).toHaveLength(0);
});

test("directory changes and npm workspace flags are not assigned local compatibility evidence", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/app/package.json": manifest({
      lint: "eslint .",
      changed: "cd ../other && npm run lint",
      sourced: ". ./setup.sh && npm run lint",
      workspace: "npm run lint --workspace other",
      prefix: "npm --prefix ../other run lint",
      safe: "echo ready && npm run-script lint",
    }),
  });
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain('script "safe"');
});

test("broad declarations still exclude fixtures and generated package scripts", async () => {
  const child = manifest({ check: "npm run lint", lint: "eslint ." });
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["**"] }),
    "packages/app/package.json": child,
    "test/fixtures/example/package.json": child,
    "generated/app/package.json": child,
    "dist/app/package.json": child,
  });
  expect(findings.map((finding) => finding.location.path)).toEqual(["packages/app/package.json"]);
});

test("malformed siblings do not suppress valid workspace diagnostics", async () => {
  const findings = await analyze({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/broken/package.json": "{",
    "packages/app/package.json": manifest({ check: "npm run lint", lint: "eslint ." }),
  });
  expect(findings.map((finding) => finding.location.path)).toEqual(["packages/app/package.json"]);
});

test("real npm-cli and turbo-vsc shapes preserve hooked targets and ignore pnpm commands", async () => {
  const findings = await analyze({
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
    "packages/npm-like/package.json": manifest({
      lint: "npm run eslint",
      lintfix: "npm run eslint -- --fix",
      posttest: "npm run lint",
      postlint: "template-oss-check",
      eslint: 'eslint "**/*.{js,cjs,ts,mjs,jsx,tsx}"',
    }),
    "packages/turbo-like/package.json": manifest({
      "vscode:prepublish": "npm run esbuild-base -- --minify",
      "esbuild-base": "esbuild ./src/extension.ts --bundle",
      copy: "pnpm run copy-darwin-arm64 && pnpm run copy-linux-x64",
    }),
  });
  expect(findings).toHaveLength(3);
  expect(findings.some((finding) => finding.message.includes('script "posttest"'))).toBe(false);
  const prepublish = findings.find((finding) =>
    finding.message.includes('script "vscode:prepublish"'),
  )!;
  expect(prepublish.aiHandoff).toContain("node --run esbuild-base -- --minify");
  expect(prepublish.aiHandoff).not.toContain("lifecycle hooks postlint");
});
