import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepositoryForRule, createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";
import { fixtures } from "./fixtures.ts";

const tempDirs = createTempDirTracker();
afterEach(() => tempDirs.cleanup());
const id = "prefer-linux-cross-compile-for-apple-build";
const meta = { id, severity: "warning" } as const;

async function scan(
  steps: readonly Record<string, unknown>[],
  job: Record<string, unknown> = {},
  workflow: Record<string, unknown> = {},
) {
  const cwd = await tempDirs.create("apl-apple-cross-compile-");
  await writeRepositoryFiles(cwd, {
    "package.json": '{"name":"example"}',
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      ...workflow,
      jobs: { build: { "runs-on": "macos-latest", ...job, steps } },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    meta,
  );
  return report.findings.filter((finding) => finding.ruleId === id);
}

test.each([
  [fixtures.preferLinuxCrossCompileForAppleBuildLike, 1],
  [fixtures.preferLinuxCrossCompileForAppleBuildOk, 0],
] as const)("Apple cross-compile fixtures: %s", async (cwd, count) => {
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    meta,
  );
  expect(report.findings.filter((finding) => finding.ruleId === id)).toHaveLength(count);
});

test("flags Rust cargo check with an Apple target", async () => {
  const findings = await scan([
    { uses: "actions/checkout@v4" },
    { uses: "dtolnay/rust-toolchain@stable" },
    { run: "rustup target add aarch64-apple-darwin" },
    { run: "cargo check --target=aarch64-apple-darwin --all-features" },
  ]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("aarch64-apple-darwin");
  expect(findings[0]?.suggestion).toContain("Linux");
  expect(findings[0]?.suggestion).not.toContain('"build"');
});

test("flags Go cross-compile with explicit GOOS, GOARCH and CGO_ENABLED=0", async () => {
  const findings = await scan(
    [
      { uses: "actions/checkout@v4" },
      { uses: "actions/setup-go@v5" },
      {
        env: { GOOS: "darwin", GOARCH: "arm64", CGO_ENABLED: "0" },
        run: "go build -o dist/app ./cmd/app",
      },
    ],
    {},
  );
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("darwin/arm64");
});

test("flags inline Go cross-compile prefixes", async () => {
  const findings = await scan([
    { uses: "actions/checkout@v4" },
    { run: "GOOS=darwin GOARCH=amd64 CGO_ENABLED=0 go build ./..." },
  ]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("darwin/amd64");
});

test("flags Go cross-compile with numeric YAML env values", async () => {
  const findings = await scan([
    { uses: "actions/checkout@v4" },
    { uses: "actions/setup-go@v5" },
    {
      env: { GOOS: "darwin", GOARCH: "arm64", CGO_ENABLED: 0 },
      run: "go build ./cmd/app",
    },
  ]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("darwin/arm64");
});

test.each([
  { label: "CGO enabled", env: { GOOS: "darwin", GOARCH: "arm64", CGO_ENABLED: "1" } },
  { label: "CGO missing", env: { GOOS: "darwin", GOARCH: "arm64" } },
  { label: "GOOS linux", env: { GOOS: "linux", GOARCH: "arm64", CGO_ENABLED: "0" } },
  { label: "GOARCH missing", env: { GOOS: "darwin", CGO_ENABLED: "0" } },
])("does not flag Go build with $label", async ({ env }) => {
  const findings = await scan([{ uses: "actions/checkout@v4" }, { env, run: "go build ./..." }]);
  expect(findings).toHaveLength(0);
});

test("flags Blood build with an explicit macOS target", async () => {
  const findings = await scan([
    { uses: "actions/checkout@v4" },
    { run: "blood pkg fetch" },
    { run: "blood build --target macos-arm64 -o dist/app" },
  ]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("macos-arm64");
});

test.each([
  { label: "cargo test", run: "cargo test" },
  { label: "cargo build with target", run: "cargo build --target aarch64-apple-darwin" },
  { label: "cargo check without target", run: "cargo check" },
  { label: "go test", run: "go test ./..." },
  { label: "blood test", run: "blood test" },
  { label: "make", run: "make build" },
])("does not flag non-check or unsupported command: $label", async ({ run }) => {
  expect(await scan([{ uses: "actions/checkout@v4" }, { run }])).toHaveLength(0);
});

test.each([
  { label: "xcodebuild", step: { run: "cargo check --target aarch64-apple-darwin && xcodebuild" } },
  {
    label: "codesign",
    step: { run: "cargo check --target aarch64-apple-darwin && codesign -s - app" },
  },
  {
    label: "brew",
    step: { run: "brew install openssl && cargo check --target aarch64-apple-darwin" },
  },
  {
    label: "command substitution",
    step: { run: "cargo check --target aarch64-apple-darwin --message-format $(echo json)" },
  },
  {
    label: "heredoc",
    step: { run: "cat <<EOF > x\nhi\nEOF\ncargo check --target aarch64-apple-darwin" },
  },
  { label: "unknown action", step: { uses: "./.github/actions/build" } },
  { label: "signing action", step: { uses: "apple-actions/import-codesign-certs@v2" } },
])("does not flag when $label is present", async ({ step }) => {
  expect(
    await scan([
      { uses: "actions/checkout@v4" },
      { run: "cargo check --target aarch64-apple-darwin" },
      step,
    ]),
  ).toHaveLength(0);
});

test.each([
  { label: "self-hosted macOS", runsOn: ["self-hosted", "macOS"] },
  { label: "larger macOS", runsOn: "macos-26-xlarge" },
  { label: "external provider macOS", runsOn: "blacksmith-4vcpu-macos-15" },
  { label: "ubuntu", runsOn: "ubuntu-latest" },
])("does not flag $label runner", async ({ runsOn }) => {
  expect(
    await scan([{ run: "cargo check --target aarch64-apple-darwin" }], { "runs-on": runsOn }),
  ).toHaveLength(0);
});

test("flags conditional jobs and steps when all visible work is cross-target checks", async () => {
  const findings = await scan(
    [
      {
        if: "github.event_name == 'push'",
        run: "cargo check --target aarch64-apple-darwin",
      },
    ],
    { if: "github.event_name == 'pull_request'" },
  );
  expect(findings).toHaveLength(1);
});

test("flags matrix jobs when every resolved target is an Apple target", async () => {
  const findings = await scan(
    [
      { uses: "actions/checkout@v4" },
      { uses: "dtolnay/rust-toolchain@stable" },
      { run: "cargo check --target ${{ matrix.target }}" },
    ],
    {
      "runs-on": "macos-15",
      strategy: { matrix: { target: ["aarch64-apple-ios", "aarch64-apple-ios-sim"] } },
    },
  );
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("aarch64-apple-ios, aarch64-apple-ios-sim");
});

test("does not flag a matrix job with a non-Apple or unresolved target", async () => {
  expect(
    await scan([{ run: "cargo check --target ${{ matrix.target }}" }], {
      strategy: {
        matrix: { target: ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"] },
      },
    }),
  ).toHaveLength(0);
  expect(
    await scan([{ run: "cargo check --target ${{ matrix.target }}" }], {
      strategy: { matrix: "${{ fromJSON(inputs.matrix) }}" },
    }),
  ).toHaveLength(0);
});

test("flags Go matrix cross-compiles with env and matrix arch resolution", async () => {
  const findings = await scan(
    [
      { uses: "actions/checkout@v4" },
      { uses: "actions/setup-go@v5" },
      {
        env: { GOOS: "darwin", GOARCH: "${{ matrix.goarch }}", CGO_ENABLED: "0" },
        run: "go build ./...",
      },
    ],
    { strategy: { matrix: { goarch: ["amd64", "arm64"] } } },
  );
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("darwin/amd64, darwin/arm64");
});

test("resolves target values from step and job env", async () => {
  const stepTarget = await scan([
    { uses: "actions/checkout@v4" },
    {
      env: { TARGET: "aarch64-apple-ios-sim" },
      run: "cargo check --target=$TARGET",
    },
  ]);
  expect(stepTarget).toHaveLength(1);
  expect(stepTarget[0]?.message).toContain("aarch64-apple-ios-sim");

  const jobTarget = await scan(
    [
      { uses: "actions/checkout@v4" },
      { uses: "dtolnay/rust-toolchain@nightly" },
      { run: "rustup show active-toolchain" },
      { run: "cargo +nightly check --target ${{ env.TARGET }}" },
    ],
    { env: { TARGET: "aarch64-apple-tvos" } },
  );
  expect(jobTarget).toHaveLength(1);
  expect(jobTarget[0]?.message).toContain("aarch64-apple-tvos");
});

test.each([
  { label: "cargo clippy", run: "cargo clippy --target aarch64-apple-ios" },
  { label: "cargo rustc", run: "cargo rustc --target=aarch64-apple-ios-sim" },
  {
    label: "cargo fetch plus check",
    run: "cargo fetch --target aarch64-apple-ios && cargo check --target aarch64-apple-ios",
  },
  {
    label: "cargo macabi target",
    run: "cargo check --target x86_64-apple-ios-macabi",
  },
  {
    label: "cargo global options",
    run: "cargo --locked check --target aarch64-apple-darwin",
  },
  {
    label: "rustup +toolchain and target install",
    run: "rustup +nightly target install aarch64-apple-ios && cargo +nightly check --target aarch64-apple-ios",
  },
])("flags check-like Rust job: $label", async ({ run }) => {
  expect(await scan([{ run }])).toHaveLength(1);
});

test("allows cross-platform setup/download actions around a cross-target check", async () => {
  const findings = await scan([
    { uses: "actions/checkout@v6" },
    { uses: "dtolnay/rust-toolchain@stable" },
    { uses: "actions/download-artifact@v4", with: { name: "web-dist" } },
    { run: "cargo check --release --target aarch64-apple-darwin --features gui" },
  ]);
  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("aarch64-apple-darwin");
});

test("allows shell conditions and read-only setup utilities around a cross-target check", async () => {
  const findings = await scan([
    { uses: "actions/checkout@v4" },
    {
      run: 'if [ -n "$CI" ]; then cargo check --target aarch64-apple-darwin; fi',
    },
    { run: 'basename "$PWD" && head -n 1 README.md >/dev/null' },
  ]);
  expect(findings).toHaveLength(1);
});

test("does not flag a job that also checks the native macOS host target", async () => {
  expect(
    await scan([
      { uses: "actions/checkout@v4" },
      { run: "cargo check --target aarch64-apple-darwin" },
      { run: "cargo check" },
    ]),
  ).toHaveLength(0);
  expect(
    await scan([
      { uses: "actions/checkout@v4" },
      { run: "cargo clippy --target aarch64-apple-darwin" },
      { run: "cargo clippy" },
    ]),
  ).toHaveLength(0);
});

test("emits one finding per job with an explicit Apple target", async () => {
  const cwd = await tempDirs.create("apl-apple-multi-");
  await writeRepositoryFiles(cwd, {
    "package.json": '{"name":"example"}',
    ".github/workflows/ci.yml": stringify({
      name: "CI",
      on: "push",
      jobs: {
        ios: {
          "runs-on": "macos-latest",
          steps: [{ run: "cargo check --target aarch64-apple-ios" }],
        },
        macos: {
          "runs-on": "macos-15",
          steps: [{ run: "cargo check --target x86_64-apple-darwin" }],
        },
        ubuntu: {
          "runs-on": "ubuntu-latest",
          steps: [{ run: "cargo check --target x86_64-apple-darwin" }],
        },
      },
    }),
  });
  const report = await analyzeRepositoryForRule(
    { cwd, targetPath: ".", mode: "strict", topCount: 1000 },
    meta,
  );
  const findings = report.findings.filter((finding) => finding.ruleId === id);
  expect(findings).toHaveLength(2);
  expect(findings.map((finding) => finding.message)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('Job "ios"'),
      expect.stringContaining('Job "macos"'),
    ]),
  );
});
