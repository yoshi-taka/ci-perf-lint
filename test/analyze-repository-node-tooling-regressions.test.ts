import { afterEach, describe, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());

type Json = Record<string, unknown>;
type Report = Awaited<ReturnType<typeof analyzeRepository>>;

function workflow(steps: unknown[]): Json {
  return { on: "pull_request", jobs: { build: { "runs-on": "ubuntu-latest", steps } } };
}

async function analyze(files: Record<string, unknown>): Promise<Report> {
  const root = await tempDirs.create("apl-node-tooling-");
  await writeRepositoryFiles(
    root,
    Object.fromEntries(
      Object.entries(files).map(([name, value]) => [
        name,
        typeof value === "string"
          ? value
          : name.endsWith(".json")
            ? JSON.stringify(value)
            : stringify(value),
      ]),
    ),
  );
  return analyzeRepository({ cwd: root, targetPath: ".", topCount: 100, mode: "exploratory" });
}

function byRule(report: Report, ruleId: string) {
  return report.findings.filter((finding) => finding.ruleId === ruleId);
}

/** Workflow-rule findings only; the same id can also be emitted as a repository diagnostic. */
function workflowFindings(report: Report, ruleId: string) {
  return byRule(report, ruleId).filter((finding) =>
    finding.location.path.startsWith(".github/workflows/"),
  );
}

const setupNode = (version: string) => ({
  uses: "actions/setup-node@v4",
  with: { "node-version": version },
});
const npmRunBuild = { run: "npm run build" };
const nodeScriptPackage = { private: true, scripts: { build: "tsc" } };

describe("prefer-node-run-over-npm-run setup-node ordering", () => {
  test("setup-node after the npm run step does not justify node --run", async () => {
    const report = await analyze({
      "package.json": nodeScriptPackage,
      ".github/workflows/ci.yml": workflow([npmRunBuild, setupNode("22")]),
    });
    expect(byRule(report, "prefer-node-run-over-npm-run")).toHaveLength(0);
  });

  test("the last setup-node before the step decides the Node version", async () => {
    const report = await analyze({
      "package.json": nodeScriptPackage,
      ".github/workflows/ci.yml": workflow([setupNode("22"), setupNode("20"), npmRunBuild]),
    });
    expect(byRule(report, "prefer-node-run-over-npm-run")).toHaveLength(0);
  });

  test("setup-node before the step keeps the node --run advice", async () => {
    const report = await analyze({
      "package.json": nodeScriptPackage,
      ".github/workflows/ci.yml": workflow([setupNode("22"), npmRunBuild]),
    });
    expect(byRule(report, "prefer-node-run-over-npm-run")).toHaveLength(1);
  });
});

describe("workspace dependency signals", () => {
  test("workspace manifests feed TypeScript and Jest signals", async () => {
    const report = await analyze({
      "package.json": { private: true, workspaces: ["packages/*"] },
      "packages/app/package.json": {
        scripts: { test: "jest" },
        devDependencies: { typescript: "5.8.5", jest: "29.7.0", jsdom: "26.0.0" },
      },
      ".github/workflows/ci.yml": workflow([{ run: "npm test --workspace app" }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
    const ts7 = byRule(report, "prefer-typescript-7-native-compiler");
    expect(ts7).toHaveLength(1);
    expect(ts7[0]?.location.path).toBe("packages/app/package.json");
  });
});

describe("prefer-jest-30-for-jest-29 test script evidence", () => {
  const jestRepo = (testScript: string) => ({
    private: true,
    scripts: { test: testScript },
    devDependencies: { jest: "29.7.0", typescript: "5.4.5", jsdom: "26.0.0" },
  });

  test("npm test is not Jest when the test script uses node --test", async () => {
    const report = await analyze({
      "package.json": jestRepo("node --test"),
      ".github/workflows/ci.yml": workflow([{ run: "npm test" }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(0);
  });

  test("npm test is Jest when the test script runs Jest", async () => {
    const report = await analyze({
      "package.json": jestRepo("jest --coverage"),
      ".github/workflows/ci.yml": workflow([{ run: "npm test" }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
  });

  const splitTestRepo = () => ({
    "package.json": {
      private: true,
      workspaces: ["packages/*"],
      scripts: { test: "node --test" },
    },
    "packages/app/package.json": {
      name: "app",
      scripts: { test: "jest" },
      devDependencies: { jest: "29.7.0", typescript: "5.4.5", jsdom: "26.0.0" },
    },
  });

  test("--workspace selects the workspace test script", async () => {
    const report = await analyze({
      ...splitTestRepo(),
      ".github/workflows/ci.yml": workflow([{ run: "npm test --workspace app" }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
  });

  test("without --workspace the root test script wins", async () => {
    const report = await analyze({
      ...splitTestRepo(),
      ".github/workflows/ci.yml": workflow([{ run: "npm test" }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(0);
  });

  test("working-directory selects the workspace test script", async () => {
    const report = await analyze({
      ...splitTestRepo(),
      ".github/workflows/ci.yml": workflow([
        { run: "npm test", "working-directory": "packages/app" },
      ]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
  });

  test("yarn workspace selects the workspace test script", async () => {
    for (const run of ["yarn workspace app test", "yarn workspace app run test"]) {
      const report = await analyze({
        ...splitTestRepo(),
        ".github/workflows/ci.yml": workflow([{ run }]),
      });
      expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
    }
  });

  test.each([
    "pnpm -r test",
    "npm --workspaces test",
    "yarn workspaces foreach -A run test",
    "yarn workspaces foreach -A npm test",
    "pnpm --filter app... test",
    "pnpm --filter ./packages/* test",
    "pnpm --filter @scope/* test",
  ])("%s selects the workspace test script", async (run) => {
    const repo = splitTestRepo();
    const app = repo["packages/app/package.json"];
    app.name = "@scope/app";
    const report = await analyze({
      ...repo,
      ".github/workflows/ci.yml": workflow([{ run }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
  });

  test("pnpm -w test parses test as the script, not the -w value", async () => {
    const report = await analyze({
      ...splitTestRepo(),
      ".github/workflows/ci.yml": workflow([{ run: "pnpm -w test" }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(0);
  });

  test("pnpm -w test still finds a root Jest test script", async () => {
    const report = await analyze({
      "package.json": jestRepo("jest --coverage"),
      ".github/workflows/ci.yml": workflow([{ run: "pnpm -w test" }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
  });

  test("repeated workspace selectors are all considered", async () => {
    const report = await analyze({
      "package.json": {
        private: true,
        workspaces: ["packages/*"],
        scripts: { test: "node --test" },
      },
      "packages/other/package.json": {
        name: "other",
        scripts: { test: "node --test" },
        devDependencies: { jest: "29.7.0", typescript: "5.4.5", jsdom: "26.0.0" },
      },
      "packages/app/package.json": {
        name: "app",
        scripts: { test: "jest" },
        devDependencies: { jest: "29.7.0", typescript: "5.4.5", jsdom: "26.0.0" },
      },
      ".github/workflows/ci.yml": workflow([{ run: "npm test -w other -w app" }]),
    });
    expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
  });

  test("cd before the package-manager command selects the target manifest", async () => {
    for (const run of ["cd packages/app && npm test", "(cd packages/app && npm test)"]) {
      const report = await analyze({
        ...splitTestRepo(),
        ".github/workflows/ci.yml": workflow([{ run }]),
      });
      expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
    }
  });

  test("does not resolve scripts after an absolute or dynamic cd", async () => {
    for (const run of ["cd /tmp && npm test", "cd $APP_DIR && npm test"]) {
      const report = await analyze({
        "package.json": jestRepo("jest"),
        ".github/workflows/ci.yml": workflow([{ run }]),
      });
      expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(0);
    }
  });

  test("follows package script chains to test", async () => {
    for (const ci of ["npm test", "npm run test", "npm run lint && npm test"]) {
      const repo = jestRepo("jest");
      const packageJson = repo as Record<string, unknown>;
      packageJson.scripts = { test: "jest", lint: "eslint .", ci };
      const report = await analyze({
        "package.json": packageJson,
        ".github/workflows/ci.yml": workflow([{ run: "npm run ci" }]),
      });
      expect(workflowFindings(report, "prefer-jest-30-for-jest-29")).toHaveLength(1);
    }
  });
});

describe("npm-script expansion builtins", () => {
  test("bun test does not expand the package test script", async () => {
    const report = await analyze({
      "package.json": { private: true, scripts: { test: "prettier --check ." } },
      ".github/workflows/ci.yml": workflow([
        { run: "bun test" },
        { run: "npx prettier --check ." },
      ]),
    });
    expect(byRule(report, "avoid-duplicate-prettier-check")).toHaveLength(0);
  });

  test("pnpm install does not expand a script named install", async () => {
    const report = await analyze({
      "package.json": { private: true, scripts: { install: "prettier --check ." } },
      ".github/workflows/ci.yml": workflow([
        { run: "pnpm install" },
        { run: "npx prettier --check ." },
      ]),
    });
    expect(byRule(report, "avoid-duplicate-prettier-check")).toHaveLength(0);
  });
});

describe("dependency cache install detection", () => {
  test("global npm installs do not count as dependency installs", async () => {
    const report = await analyze({
      "package.json": { private: true },
      ".github/workflows/ci.yml": workflow([setupNode("22"), { run: "npm install -g npm@latest" }]),
    });
    expect(byRule(report, "missing-dependency-cache")).toHaveLength(0);
  });

  test("project npm installs still count", async () => {
    const report = await analyze({
      "package.json": { private: true },
      ".github/workflows/ci.yml": workflow([setupNode("22"), { run: "npm ci" }]),
    });
    expect(byRule(report, "missing-dependency-cache")).toHaveLength(1);
  });
});

describe("wasteful-npm-global-install alternative installs", () => {
  test("bare yarn counts as a package install", async () => {
    const report = await analyze({
      "package.json": { private: true },
      ".github/workflows/ci.yml": workflow([{ run: "yarn" }, { run: "npm install -g npm@latest" }]),
    });
    expect(byRule(report, "wasteful-npm-global-install")).toHaveLength(1);
  });

  test("yarn --immutable counts as a package install", async () => {
    const report = await analyze({
      "package.json": { private: true },
      ".github/workflows/ci.yml": workflow([
        { run: "yarn --immutable" },
        { run: "npm install -g npm@latest" },
      ]),
    });
    expect(byRule(report, "wasteful-npm-global-install")).toHaveLength(1);
  });
});
