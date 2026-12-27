import { symlink } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(() => dirs.cleanup());
const manifest = '[package]\nname="app"\nversion="0.1.0"\n[workspace]\nmembers=[]\n';
const testStep = { run: "cargo test --workspace" };
const job = (steps: Record<string, unknown>[], extra = {}) => ({
  "runs-on": "ubuntu-latest",
  steps: [{ uses: "actions/checkout@v4" }, ...steps],
  ...extra,
});
async function scan(jobs: Record<string, unknown>, files: Record<string, string>, extra = {}) {
  const root = await dirs.create("apl-rust-workflow-projects-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify({ on: "push", jobs, ...extra }),
    ...files,
  });
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return {
    root,
    hits: report.findings.filter(
      (f) => f.ruleId === "prefer-nextest-for-heavy-rust-tests" && f.scope !== "repository",
    ),
    repositoryHits: report.findings.filter(
      (f) => f.ruleId === "prefer-nextest-for-heavy-rust-tests" && f.scope === "repository",
    ),
  };
}

test("tokenizers regression: matrix workspace tests under a child are no longer gated by root manifest", async () => {
  const { hits } = await scan(
    {
      build_and_test: job(
        [
          { run: "cargo build --workspace --all-targets --verbose" },
          {
            run: "cargo test --workspace --verbose --lib --no-fail-fast\ncargo test --workspace --verbose --doc --no-fail-fast",
            shell: "bash",
          },
        ],
        {
          strategy: { matrix: { os: ["ubuntu-latest", "windows-latest", "macOS-latest"] } },
          defaults: { run: { "working-directory": "tokenizers" } },
        },
      ),
    },
    { "tokenizers/Cargo.toml": manifest },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "tokenizers"');
  expect(hits[0]?.aiHandoff).toContain("preserve intentional");
  expect(hits[0]?.suggestion).toContain("cargo test --doc");
});

test("a filtered single-target matrix test is not treated as heavy", async () => {
  const { hits } = await scan(
    {
      loom: job(
        [
          {
            run: "cargo test --lib --release --features full -- --nocapture loom_blocking",
            "working-directory": "tokio",
          },
        ],
        { strategy: { matrix: { sharded_blocking_queue: ["0", "1"] } } },
      ),
    },
    {
      "Cargo.toml": '[workspace]\nmembers=["tokio","tokio-util"]\n',
      "tokio/Cargo.toml": '[package]\nname="tokio"\nversion="0.1.0"\n',
      "tokio-util/Cargo.toml": '[package]\nname="tokio-util"\nversion="0.1.0"\n',
    },
  );
  expect(hits).toEqual([]);
});

test("an unfiltered matrix test remains heavy", async () => {
  const { hits } = await scan(
    {
      matrix: job([{ run: "cargo test --lib --release --features full" }], {
        strategy: { matrix: { os: ["ubuntu-latest", "windows-latest"] } },
      }),
    },
    { "Cargo.toml": manifest },
  );
  expect(hits).toHaveLength(1);
});

test("root/sibling nextest config cannot exempt another independent workspace", async () => {
  const { hits } = await scan(
    {
      child: job([{ ...testStep, "working-directory": "child" }]),
      sibling: job([{ ...testStep, "working-directory": "sibling" }]),
      root: job([testStep]),
    },
    {
      "Cargo.toml": manifest,
      ".config/nextest.toml": "",
      "child/Cargo.toml": manifest,
      "sibling/Cargo.toml": manifest,
      "sibling/.config/nextest.toml": "",
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('Job "child"');
});

test.each(["--manifest-path child/Cargo.toml", "--manifest-path=child/Cargo.toml"])(
  "literal manifest selector resolves its own project: %s",
  async (selector) => {
    const { hits } = await scan(
      { check: job([{ run: `cargo test --workspace ${selector}` }]) },
      { "Cargo.toml": manifest, ".config/nextest.toml": "", "child/Cargo.toml": manifest },
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.message).toContain('project "child"');
  },
);

test("step > job > workflow cwd and nearest manifest are respected", async () => {
  const { hits } = await scan(
    {
      check: job([{ ...testStep, "working-directory": "enabled" }, testStep], {
        defaults: { run: { "working-directory": "child/tests" } },
      }),
    },
    {
      "enabled/Cargo.toml": manifest,
      "enabled/.config/nextest.toml": "",
      "child/Cargo.toml": manifest,
      "child/tests/.keep": "",
    },
    { defaults: { run: { "working-directory": "wrong" } } },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "child"');
});

test("an earlier light or adopted invocation does not hide a later eligible project", async () => {
  const { hits } = await scan(
    {
      check: job([
        { run: "cargo test", "working-directory": "light" },
        { ...testStep, "working-directory": "enabled" },
        { ...testStep, "working-directory": "heavy" },
      ]),
    },
    {
      "light/Cargo.toml": '[package]\nname="light"\nversion="0.1.0"\n',
      "enabled/Cargo.toml": manifest,
      "enabled/.config/nextest.toml": "",
      "heavy/Cargo.toml": manifest,
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "heavy"');
});

test.each([
  { ...testStep, "working-directory": "${{ matrix.path }}" },
  { ...testStep, "working-directory": "../outside" },
  { run: "cd child && cargo test --workspace" },
  { run: "source state.sh\ncargo test --workspace" },
  { run: "cargo test --workspace --manifest-path $MANIFEST" },
  { run: "cargo test --workspace --manifest-path missing/Cargo.toml" },
  { run: "cargo test --workspace --manifest-path=other.toml" },
  { run: "cargo test --workspace --manifest-path" },
  { ...testStep, shell: "pwsh" },
  { ...testStep, env: ["not-a-map"] },
  { ...testStep, "working-directory": ["not-a-path"] },
])("unknown context never falls back to the root manifest: %j", async (step) => {
  const { hits } = await scan({ check: job([step]) }, { "Cargo.toml": manifest });
  expect(hits).toEqual([]);
});

test("tokenizers wasmtime shape is unclassified rather than a host-nextest recommendation", async () => {
  const { hits } = await scan(
    {
      wasm: job(
        [
          {
            run: "cargo test -p bitcannon --target wasm32-wasip1",
            env: { CARGO_TARGET_WASM32_WASIP1_RUNNER: "wasmtime run --" },
          },
        ],
        { strategy: { matrix: { rustflags: ["", "-C target-feature=+simd128"] } } },
      ),
    },
    { "Cargo.toml": manifest },
  );
  expect(hits).toEqual([]);
});

test.each([
  { run: "cargo test --workspace --target=x86_64-unknown-linux-gnu" },
  { ...testStep, env: { CARGO_BUILD_TARGET: "aarch64-unknown-linux-gnu" } },
  { run: "CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_RUNNER=qemu cargo test --workspace" },
])("visible custom target/runner is not assumed equivalent: %j", async (step) => {
  const { hits } = await scan({ check: job([step]) }, { "Cargo.toml": manifest });
  expect(hits).toEqual([]);
});

test("runtime target writes stay job-local and cannot exempt an earlier test", async () => {
  const write = { run: 'echo "CARGO_BUILD_TARGET=$TARGET" >> "$GITHUB_ENV"' };
  const { hits } = await scan(
    {
      earlier: job([testStep, write]),
      later: job([write, testStep]),
      independent: job([testStep]),
    },
    { "Cargo.toml": manifest },
  );
  expect(hits).toHaveLength(2);
  expect(hits.some((f) => f.message.includes('Job "later"'))).toBe(false);
});

test("declared member resolves to its actual workspace instead of staying unclassified", async () => {
  const { hits } = await scan(
    { child: job([{ ...testStep, "working-directory": "member" }]) },
    {
      "Cargo.toml": '[workspace]\nmembers=["member"]\n',
      "member/Cargo.toml": '[package]\nname="member"\nversion="0.1.0"\n',
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "."');
});

test("job nextest installation remains the existing explicit exemption, without leaking jobs", async () => {
  const { hits } = await scan(
    {
      installed: job([{ run: "cargo install cargo-nextest --locked" }, testStep]),
      independent: job([testStep]),
    },
    { "Cargo.toml": manifest },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('Job "independent"');
});

test("checkout mapping is bounded and foreign checkouts stay unknown", async () => {
  const { hits } = await scan(
    {
      local: {
        "runs-on": "ubuntu-latest",
        steps: [
          { uses: "actions/checkout@v4", with: { path: "source" } },
          { ...testStep, "working-directory": "source/child" },
        ],
      },
      foreign: {
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "actions/checkout@v4", with: { repository: "foreign/repo" } }, testStep],
      },
    },
    { "Cargo.toml": manifest, "child/Cargo.toml": manifest },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "child"');
});

test("external manifest or nextest config links leave the child unclassified", async () => {
  const outside = await dirs.create("apl-rust-external-");
  await writeRepositoryFiles(outside, { "Cargo.toml": manifest, "nextest.toml": "" });
  const { root } = await scan(
    {
      manifest: job([{ ...testStep, "working-directory": "linked" }]),
      config: job([{ ...testStep, "working-directory": "configured" }]),
    },
    { "linked/.keep": "", "configured/Cargo.toml": manifest },
  );
  await symlink(path.join(outside, "Cargo.toml"), path.join(root, "linked/Cargo.toml"));
  await symlink(path.join(outside, "nextest.toml"), path.join(root, "configured/nextest.toml"));
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  expect(
    report.findings.filter(
      (f) => f.ruleId === "prefer-nextest-for-heavy-rust-tests" && f.scope !== "repository",
    ),
  ).toEqual([]);
});

test("a Cargo.toml comment mentioning nextest is not nextest evidence", async () => {
  const matrixJob = () =>
    job([{ run: "cargo test --workspace" }], {
      strategy: { matrix: { os: ["ubuntu-latest", "windows-latest"] } },
    });
  const comment = await scan(
    { matrix: matrixJob() },
    { "Cargo.toml": `${manifest}# TODO: cargo-nextest\n` },
  );
  expect(comment.hits).toHaveLength(1);

  const configured = await scan(
    { matrix: matrixJob() },
    { "Cargo.toml": `${manifest}[workspace.metadata.nextest]\n` },
  );
  expect(configured.hits).toEqual([]);
});

test("a positional TESTNAME after --lib is a focused filter", async () => {
  const { hits } = await scan(
    {
      loom: job([{ run: "cargo test --lib my_test" }], {
        strategy: { matrix: { os: ["ubuntu-latest", "windows-latest"] } },
      }),
    },
    { "Cargo.toml": manifest },
  );
  expect(hits).toEqual([]);
});

const workspaceManifest = '[workspace]\nmembers=["a","b"]\n';

test("Makefile nextest adoption silences repository advice but not plain cargo test", async () => {
  const { hits, repositoryHits } = await scan(
    {
      literal: job([{ run: "cargo test --workspace" }]),
      make: job([{ run: "make nextest" }]),
    },
    {
      "Cargo.toml": workspaceManifest,
      "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
      "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
      Makefile: "nextest:\n\tcargo nextest run --workspace\n",
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('Job "literal"');
  expect(repositoryHits).toEqual([]);
});

test("matrix-expanded make target resolves included nextest recipe", async () => {
  const { hits, repositoryHits } = await scan(
    {
      make: job([{ run: "make -s ${{ matrix.test_task }}" }], {
        strategy: { matrix: { test_task: ["check", "zjit-check"] } },
      }),
    },
    {
      "Cargo.toml": workspaceManifest,
      "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
      "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
      Makefile: "CARGO ?= cargo\ninclude zjit/zjit.mk\n",
      "zjit/zjit.mk":
        "zjit-check:\n\t$(MAKE) zjit-test\nzjit-test:\n\t$(CARGO) nextest run --workspace\n",
    },
  );
  expect(hits).toEqual([]);
  expect(repositoryHits).toEqual([]);
});

test("literal recipe cargo test is traced with its make directory", async () => {
  const { hits, repositoryHits } = await scan(
    {
      make: job([{ run: "make test" }]),
    },
    {
      "Cargo.toml": workspaceManifest,
      "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
      "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
      Makefile: "CARGO ?= cargo\ntest:\n\t$(CARGO) test --workspace\n",
    },
  );
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain("through a Makefile recipe");
  expect(repositoryHits).toHaveLength(1);
});

test("opaque Makefile scripts abstain from proof while repository advice remains", async () => {
  const { hits, repositoryHits } = await scan(
    { make: job([{ run: "make test" }]) },
    {
      "Cargo.toml": workspaceManifest,
      "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
      "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
      Makefile: "test:\n\t./scripts/test.sh\n",
    },
  );
  expect(hits).toEqual([]);
  expect(repositoryHits).toHaveLength(1);
});

test("printed nextest text in a Makefile recipe is not adoption evidence", async () => {
  const { hits, repositoryHits } = await scan(
    { make: job([{ run: "make test" }]) },
    {
      "Cargo.toml": workspaceManifest,
      "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
      "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
      Makefile: "test:\n\techo 'cargo nextest run --workspace'\n",
    },
  );
  expect(hits).toEqual([]);
  expect(repositoryHits).toHaveLength(1);
});

test.each([
  {
    name: "cargo miri nextest run",
    step: { run: "cargo miri nextest run --manifest-path zjit/Cargo.toml" },
  },
  {
    name: "install-action tool input",
    step: { uses: "taiki-e/install-action@v2", with: { tool: "nextest@0.9" } },
  },
])("visible nextest adoption suppresses repository advice: $name", async ({ step }) => {
  const { hits, repositoryHits } = await scan(
    { test: job([step]) },
    {
      "Cargo.toml": workspaceManifest,
      "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
      "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
    },
  );
  expect(hits).toEqual([]);
  expect(repositoryHits).toEqual([]);
});

test("printed miri nextest text is not repository adoption evidence", async () => {
  const { hits, repositoryHits } = await scan(
    { test: job([{ run: "echo 'cargo miri nextest run'" }]) },
    {
      "Cargo.toml": workspaceManifest,
      "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
      "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
    },
  );
  expect(hits).toEqual([]);
  expect(repositoryHits).toHaveLength(1);
});
