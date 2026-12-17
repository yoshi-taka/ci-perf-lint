import { afterEach, expect, test } from "bun:test";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import {
  cleanupFixture,
  expectEveryPlatformHasFindings,
  makeEquivalentWorkflowFixtures,
} from "./cross-platform-invariance-helpers.ts";

const tempDirs = createTempDirTracker();
afterEach(async () => {
  await tempDirs.cleanup();
});

async function analyze(
  runs: string[],
  files: Record<string, string> = {},
  stepExtra: string[] = [],
) {
  const root = await tempDirs.create("apl-command-semantics-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": `name: CI\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n${runs.map((run, i) => `      - run: ${JSON.stringify(run)}\n${stepExtra[i] ?? ""}`).join("")}`,
    ...files,
  });
  return analyzeRepository({ cwd: root, targetPath: ".", topCount: 1000, mode: "exploratory" });
}

test.each(["--workspace=app", "--workspace app", "--prefix=app", "--if-present", "--silent"])(
  "preserves npm semantics by excluding %s from node-run advice",
  async (flag) => {
    const report = await analyze([`npm run lint ${flag}`], {
      "package.json": JSON.stringify({
        scripts: { lint: "node lint.js", ci: `npm run lint ${flag}` },
      }),
    });
    expect(report.findings.filter((f) => f.ruleId === "prefer-node-run-over-npm-run")).toHaveLength(
      0,
    );
  },
);

test("node-run advice preserves arguments after the npm -- separator", async () => {
  const report = await analyze(["npm run lint -- --fix src"], {
    "package.json": '{"scripts":{"lint":"node lint.js"}}',
  });
  const finding = report.findings.find((f) => f.ruleId === "prefer-node-run-over-npm-run");
  expect(finding?.aiHandoff).toContain("node --run lint -- --fix src");
});

test.each([
  [
    "cargo build --target=x86_64-unknown-linux-gnu",
    "cargo test --target=aarch64-unknown-linux-gnu",
  ],
  ["cd app-a && cargo build", "cd app-b && cargo test"],
  ["cargo build --profile=dev", "cargo test --profile=release"],
  ["cargo build --manifest-path=one/Cargo.toml", "cargo test --manifest-path=two/Cargo.toml"],
  ["cargo build --config build.rustflags=one", "cargo test --config build.rustflags=two"],
])(
  "does not remove a Cargo build with distinct or unknown conditions: %s",
  async (build, testRun) => {
    const report = await analyze([build, testRun]);
    expect(report.findings.some((f) => f.ruleId === "cargo-build-before-test")).toBe(false);
  },
);

test("Cargo comparison recognizes equivalent equals/space flags and feature order", async () => {
  const report = await analyze([
    "cargo build --target=wasm32-unknown-unknown --features=b,a",
    "cargo test --target wasm32-unknown-unknown --features a,b",
  ]);
  expect(report.findings.filter((f) => f.ruleId === "cargo-build-before-test")).toHaveLength(1);
});

test.each([
  ["CI=1 cargo build", "CI=1 cargo test"],
  ["cargo +nightly build", "cargo +nightly test"],
  ["cargo --locked build", "cargo --locked test"],
])("Cargo comparison recognizes prefixed invocations: %s / %s", async (build, testRun) => {
  const report = await analyze([build, testRun]);
  expect(report.findings.filter((f) => f.ruleId === "cargo-build-before-test")).toHaveLength(1);
});

test.each([
  ["        working-directory: one\n", "        working-directory: two\n"],
  [
    "        env:\n          RUSTFLAGS: -Copt-level=1\n",
    "        env:\n          RUSTFLAGS: -Copt-level=2\n",
  ],
])("Cargo comparison preserves execution context", async (buildExtra, testExtra) => {
  const report = await analyze(["cargo build", "cargo test"], {}, [buildExtra, testExtra]);
  expect(report.findings.some((f) => f.ruleId === "cargo-build-before-test")).toBe(false);
});

test.each([
  ["pnpm install", { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" }],
  ["yarn install", { "package.json": '{"packageManager":"yarn@4.0.0"}' }],
  ["pnpm install --prefer-offline --frozen-lockfile", {}],
  ["bun install --ignore-scripts --frozen-lockfile", {}],
  ["yarn install --inline-builds --immutable", {}],
])("recognizes frozen flags or CI defaults: %s", async (run, files) => {
  const report = await analyze([run], files);
  expect(report.findings.some((f) => f.ruleId === "prefer-frozen-lockfile")).toBe(false);
});

test.each([
  "pnpm install --no-frozen-lockfile",
  "pnpm install --frozen-lockfile=false",
  "yarn install --immutable=false",
  "bun install",
])("reports disabled frozen behavior: %s", async (run) => {
  const report = await analyze([run], { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" });
  expect(report.findings.filter((f) => f.ruleId === "prefer-frozen-lockfile")).toHaveLength(1);
});

test.each([
  "cat <<EOF\nbun install\nEOF",
  "cat <<'EOF'\nbun install\nEOF",
  'cat <<"EOF"\nbun install\nEOF',
  "cat <<-EOF\n\tbun install\n\tEOF",
  "cat 3<<EOF\nbun install\nEOF",
  "cat <<EOF > instructions.txt\nbun install\nEOF",
  "cat <<ONE <<TWO\npnpm install --no-frozen-lockfile\nONE\nbun install\nTWO",
  "cat <<EOF\nyarn install --immutable=false\nEOF",
  "cat <<EOF\nbun install", // Unterminated input is also opaque.
  "cat <<< 'bun install'",
  "sh <<EOF\nbun install\nEOF",
  "bun install\ncat <<EOF\ninstructions\nEOF", // Entire script, not just the body.
])("does not infer installs in heredoc scripts: %s", async (run) => {
  const report = await analyze([run]);
  expect(report.findings.some((f) => f.ruleId === "prefer-frozen-lockfile")).toBe(false);
});

test("heredoc exclusion cannot hide an install in another step", async () => {
  const report = await analyze(["cat <<EOF\nbun install\nEOF", "bun install"]);
  expect(report.findings.filter((f) => f.ruleId === "prefer-frozen-lockfile")).toHaveLength(1);
});

test.each([
  [["cat <<EOF\nbun install\nEOF"], false],
  [["cat <<'EOF'\nbun install\nEOF", "bun install"], true],
  [["echo '<<EOF'\nbun install"], true],
] as const)(
  "frozen-lockfile input boundaries agree across CI platforms: %s",
  async (runs, expected) => {
    const root = await makeEquivalentWorkflowFixtures({
      steps: runs.map((run) => JSON.stringify(run)),
    });
    try {
      const report = await analyzeRepository({
        cwd: root,
        targetPath: ".",
        topCount: 1000,
        mode: "exploratory",
      });
      expect(report.workflowCount).toBe(4);
      const findings = report.findings.filter(
        (finding) => finding.ruleId === "prefer-frozen-lockfile",
      );
      if (expected) {
        expectEveryPlatformHasFindings(findings, "prefer-frozen-lockfile");
        expect(findings).toHaveLength(4);
      } else {
        expect(findings).toEqual([]);
      }
    } finally {
      await cleanupFixture(root);
    }
  },
);

test.each([
  "echo '<<EOF'\nbun install",
  'echo "<<EOF"\nbun install',
  'echo "<" "<" EOF\nbun install',
  "echo \\<\\<EOF\nbun install",
  "# cat <<EOF\nbun install",
  "echo instructions # cat <<EOF\nbun install",
  "cat < instructions.txt\nbun install",
])("heredoc-like text is not an input body: %s", async (run) => {
  const report = await analyze([run]);
  expect(report.findings.filter((f) => f.ruleId === "prefer-frozen-lockfile")).toHaveLength(1);
});

test.each([
  'out="$(mktemp -d)/app"\nnode ./cli.js create app --out "$out"\ncd "$out"\npnpm install',
  'workspace_root=$(mktemp -d)\ncd "$workspace_root"\nnode ./cli.js create test-workspace\ncd test-workspace\npnpm install',
  'cd "$(mktemp -d)"\npnpm install',
  'cd "$RUNNER_TEMP"\npnpm install',
  'cd "${{ runner.temp }}/project"\npnpm install',
])(
  "installs in throwaway scaffold directories have no committed lockfile to freeze: %j",
  async (run) => {
    const report = await analyze([run], { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" });
    expect(report.findings.filter((f) => f.ruleId === "prefer-frozen-lockfile")).toHaveLength(0);
  },
);

test.each([
  'tmp="$(mktemp -d)"\ncp dist/*.tgz "$tmp/"\npnpm install',
  'cd app\ntmp="$(mktemp -d)"\ncp dist/*.tgz "$tmp/"\ncd app\npnpm install',
])(
  "mktemp for artifacts does not excuse an install with a tracked repo directory: %j",
  async (run) => {
    const report = await analyze([run]);
    expect(report.findings.filter((f) => f.ruleId === "prefer-frozen-lockfile")).toHaveLength(1);
  },
);

test("pnpm respects an explicit workflow CI override", async () => {
  const report = await analyze(["pnpm install"], { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" }, [
    "        env:\n          CI: false\n",
  ]);
  expect(report.findings.some((f) => f.ruleId === "prefer-frozen-lockfile")).toBe(true);
});

test("pnpm inherits a root npmrc setting even when the package npmrc has unrelated settings", async () => {
  const report = await analyze(
    ["pnpm install"],
    {
      ".npmrc": "frozen-lockfile=false\n",
      "app/.npmrc": "prefer-offline=true\n",
      "app/pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    },
    ["        working-directory: app\n"],
  );
  expect(report.findings.some((f) => f.ruleId === "prefer-frozen-lockfile")).toBe(true);
});

test("Yarn respects a boolean immutable env override", async () => {
  const report = await analyze(
    ["yarn install"],
    { "package.json": '{"packageManager":"yarn@4.0.0"}' },
    ["        env:\n          YARN_ENABLE_IMMUTABLE_INSTALLS: false\n"],
  );
  expect(report.findings.some((f) => f.ruleId === "prefer-frozen-lockfile")).toBe(true);
});

test.each([
  ["pip install requests", "pip install pytest"],
  ["pip install -r requirements.txt", "pip install -r requirements-dev.txt"],
  ["gradle build", "gradle test"],
  ["mvn package", "mvn test"],
  ["npm install foo", "npm install bar"],
])("does not classify different commands as duplicate installs: %s", async (first, second) => {
  const report = await analyze([first, second]);
  expect(report.findings.some((f) => f.ruleId === "repeated-install-in-same-job")).toBe(false);
});

test("still detects an identical pip requirements install twice", async () => {
  const report = await analyze([
    "pip install -r requirements.txt",
    "pip install -r requirements.txt",
  ]);
  expect(report.findings.filter((f) => f.ruleId === "repeated-install-in-same-job")).toHaveLength(
    1,
  );
});

test.each(["pip install pytest", "npm install jest", "playwright install", "echo pytest"])(
  "worker advice needs a test invocation, not %s",
  async (run) => {
    const report = await analyze([run]);
    expect(
      report.findings.some((f) => f.ruleId === "missing-test-worker-tuning-for-standard-runner"),
    ).toBe(false);
  },
);

test("worker advice still detects python -m pytest", async () => {
  const report = await analyze(["python -m pytest"]);
  expect(
    report.findings.some((f) => f.ruleId === "missing-test-worker-tuning-for-standard-runner"),
  ).toBe(true);
});

test("worker flags in another shell command do not tune the test invocation", async () => {
  const report = await analyze(["echo --maxWorkers=2 && npx jest"]);
  expect(
    report.findings.some((f) => f.ruleId === "missing-test-worker-tuning-for-standard-runner"),
  ).toBe(true);
});

test("npm install has one canonical diagnostic anchored to its step", async () => {
  const report = await analyze(["npm install"], {
    "package.json": "{}",
    "package-lock.json": '{"lockfileVersion":3,"packages":{}}',
  });
  const findings = report.findings.filter((f) =>
    ["prefer-npm-ci", "npm-ci-over-npm-install"].includes(f.ruleId),
  );
  expect(findings).toHaveLength(1);
  expect(findings[0]?.ruleId).toBe("prefer-npm-ci");
  expect(findings[0]?.location.line).toBeGreaterThan(1);
});

test.each([
  "npm install --global",
  "npm install -g",
  "npm install --package-lock-only",
  "npm install --dry-run",
])("does not replace intentional npm command: %s", async (run) => {
  const report = await analyze([run]);
  expect(report.findings.some((f) => f.ruleId === "prefer-npm-ci")).toBe(false);
});

test("standalone npm global upgrade is not a project install", async () => {
  const report = await analyze(["npm install -g npm@latest"]);
  expect(
    report.findings.some((f) => f.ruleId === "unnecessary-npm-global-upgrade-before-npm-install"),
  ).toBe(false);
});

test("npm global upgrade before npm ci still fires", async () => {
  const report = await analyze(["npm install -g npm@latest", "npm ci"]);
  expect(
    report.findings.filter((f) => f.ruleId === "unnecessary-npm-global-upgrade-before-npm-install"),
  ).toHaveLength(1);
});

test("npm publish text inside echo does not suppress wasteful global install", async () => {
  const report = await analyze([
    "npm install -g npm@latest",
    "pnpm install",
    'echo "::warning::npm publish failed"',
  ]);
  expect(report.findings.filter((f) => f.ruleId === "wasteful-npm-global-install")).toHaveLength(1);
});

test("a real npm publish still suppresses wasteful global install", async () => {
  const report = await analyze(["npm install -g npm@latest", "pnpm install", "npm publish"]);
  expect(report.findings.some((f) => f.ruleId === "wasteful-npm-global-install")).toBe(false);
});

test("OIDC trusted publishing evidence suppresses the wasteful npm global upgrade", async () => {
  const root = await tempDirs.create("apl-npm-oidc-");
  await writeRepositoryFiles(root, {
    ".github/workflows/release.yml": `name: Release\non:\n  push:\n    branches: [main]\npermissions:\n  contents: read\n  id-token: write\njobs:\n  release:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: oven-sh/setup-bun@v2\n      - uses: actions/setup-node@v7\n        with:\n          node-version: 24\n          registry-url: https://registry.npmjs.org\n      - run: npm install -g npm@11\n      - run: bun install --frozen-lockfile\n      - run: bun run release\n        env:\n          NPM_CONFIG_PROVENANCE: "true"\n`,
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 1000,
    mode: "exploratory",
  });
  expect(report.findings.some((f) => f.ruleId === "wasteful-npm-global-install")).toBe(false);
});

test("registry-url alone suppresses the wasteful npm global upgrade", async () => {
  const root = await tempDirs.create("apl-npm-registry-url-");
  await writeRepositoryFiles(root, {
    ".github/workflows/release.yml": `name: Release\non:\n  push:\n    branches: [main]\njobs:\n  release:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: oven-sh/setup-bun@v2\n      - uses: actions/setup-node@v7\n        with:\n          node-version: 24\n          registry-url: https://registry.npmjs.org\n      - run: npm install -g npm@11\n      - run: bun install --frozen-lockfile\n`,
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 1000,
    mode: "exploratory",
  });
  expect(report.findings.some((f) => f.ruleId === "wasteful-npm-global-install")).toBe(false);
});

test("npm global upgrade without trusted publishing evidence still fires", async () => {
  const root = await tempDirs.create("apl-npm-no-oidc-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": `name: CI\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: oven-sh/setup-bun@v2\n      - run: npm install -g npm@latest\n      - run: bun install --frozen-lockfile\n`,
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    topCount: 1000,
    mode: "exploratory",
  });
  expect(report.findings.filter((f) => f.ruleId === "wasteful-npm-global-install")).toHaveLength(1);
});

test("npm ci advice requires a lockfile in the install directory", async () => {
  const withLock = await analyze(["cd sub && npm install"], {
    "sub/package.json": "{}",
    "sub/package-lock.json": '{"lockfileVersion":3,"packages":{}}',
  });
  expect(withLock.findings.filter((f) => f.ruleId === "prefer-npm-ci")).toHaveLength(1);

  const withoutLock = await analyze(["cd sub && npm install"], {
    "sub/package.json": "{}",
  });
  expect(withoutLock.findings.some((f) => f.ruleId === "prefer-npm-ci")).toBe(false);
});
