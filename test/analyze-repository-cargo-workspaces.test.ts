import path from "node:path";
import { symlink } from "node:fs/promises";
import { afterEach, expect, test } from "bun:test";
import { stringify } from "yaml";
import { analyzeRepository } from "../src/repo.ts";
import { cargoProjectIndex } from "../src/cargo-projects.ts";
import { RepositoryScanContext } from "../src/repository-scan-context.ts";
import { createTempDirTracker, writeRepositoryFiles } from "./helpers.ts";

const dirs = createTempDirTracker();
afterEach(() => dirs.cleanup());
const pkg = (name: string, dependencies = true) =>
  `[package]\nname="${name}"\nversion="0.1.0"\n${dependencies ? '[dependencies]\nserde="1"\n' : ""}`;
const workspace = (members: string[], extra = "") =>
  `[workspace]\nmembers=${JSON.stringify(members)}\n${extra}`;
const job = (steps: Record<string, unknown>[], extra = {}) => ({
  "runs-on": "ubuntu-latest",
  steps: [{ uses: "actions/checkout@v4" }, ...steps],
  ...extra,
});
async function setup(files: Record<string, string>, jobs: Record<string, unknown> = {}) {
  const root = await dirs.create("apl-cargo-workspaces-");
  await writeRepositoryFiles(root, {
    ".github/workflows/ci.yml": stringify({ on: "push", jobs }),
    ...files,
  });
  return root;
}
async function findings(root: string, rule = "prefer-cargo-shear-in-ci") {
  const report = await analyzeRepository({
    cwd: root,
    targetPath: ".",
    mode: "strict",
    topCount: 1000,
  });
  return report.findings.filter((f) => f.ruleId === rule);
}
const nextestWorkflow = async (root: string) =>
  (await findings(root, "prefer-nextest-for-heavy-rust-tests")).filter(
    (f) => f.scope !== "repository",
  );
const members = async (root: string, directory: string) =>
  cargoProjectIndex(new RepositoryScanContext(root, [])).resolve(directory);

test("codex regression: a checked child workspace cannot exempt another CI-referenced workspace", async () => {
  const root = await setup(
    {
      "codex-rs/Cargo.toml": workspace(["core"]),
      "codex-rs/core/Cargo.toml": pkg("core"),
      "tools/argument-comment-lint/Cargo.toml": `${pkg("lint")}\n[workspace]\n`,
    },
    {
      shear: job([{ run: "cargo shear --deny-warnings" }], {
        defaults: { run: { "working-directory": "codex-rs" } },
      }),
      lint: job([
        { run: "cargo test --locked", "working-directory": "tools/argument-comment-lint" },
      ]),
    },
  );
  const hits = await findings(root);
  expect(hits).toHaveLength(1);
  expect(hits[0]?.location.path).toBe("tools/argument-comment-lint/Cargo.toml");
  expect(hits[0]?.aiHandoff).toContain("intentional");
});

test("tokenizers regression: a child-only Cargo build opens the Rust collector gate", async () => {
  const root = await setup(
    { "bindings/python/Cargo.toml": pkg("python") },
    {
      check: job([
        {
          run: "cargo build --target i686-pc-windows-msvc --manifest-path ./bindings/python/Cargo.toml",
        },
      ]),
    },
  );
  expect((await findings(root)).map((f) => f.location.path)).toEqual([
    "bindings/python/Cargo.toml",
  ]);
});

test("Codex single-package workspace is one member, not an uncounted heavy workspace", async () => {
  const root = await setup(
    { "tools/lint/Cargo.toml": `${pkg("lint")}\n[workspace]\n` },
    {
      argument_comment_lint_package: job([
        { run: "cargo test --locked", "working-directory": "tools/lint" },
      ]),
    },
  );
  expect((await members(root, "tools/lint"))?.packages.map((p) => p.directory)).toEqual([
    "tools/lint",
  ]);
  expect(await nextestWorkflow(root)).toEqual([]);
  expect(await findings(root)).toHaveLength(1);
});

test("the root package is included alongside explicitly declared members", async () => {
  const root = await setup({
    "Cargo.toml": `${pkg("root")}\n${workspace(["a"])}`,
    "a/Cargo.toml": pkg("a"),
  });
  expect((await members(root, "."))?.packages.map((p) => p.directory)).toEqual([".", "a"]);
});

test("clearing the scan snapshot invalidates Cargo membership as well", async () => {
  const root = await setup({ "Cargo.toml": workspace(["a"]), "a/Cargo.toml": pkg("a") });
  const scan = new RepositoryScanContext(root, []);
  expect((await cargoProjectIndex(scan).resolve("."))?.packages).toHaveLength(1);
  await writeRepositoryFiles(root, {
    "Cargo.toml": workspace(["a", "b"]),
    "b/Cargo.toml": pkg("b"),
  });
  scan.clearCaches();
  expect((await cargoProjectIndex(scan).resolve("."))?.packages).toHaveLength(2);
});

test("glob members and excludes resolve to the workspace's nextest config", async () => {
  const root = await setup(
    {
      "Cargo.toml": workspace(["crates/*"], 'exclude=["crates/excluded"]\n'),
      ".config/nextest.toml": "",
      "crates/a/Cargo.toml": pkg("a"),
      "crates/b/Cargo.toml": pkg("b"),
      "crates/excluded/Cargo.toml": pkg("excluded"),
    },
    {
      member: job([{ run: "cargo test --workspace", "working-directory": "crates/a" }]),
      excluded: job([{ run: "cargo test --workspace", "working-directory": "crates/excluded" }]),
    },
  );
  expect((await members(root, "crates/a"))?.packages.map((p) => p.directory)).toEqual([
    "crates/a",
    "crates/b",
  ]);
  const hits = await nextestWorkflow(root);
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "crates/excluded"');
});

test("a member-local nextest file does not exempt the whole workspace", async () => {
  const root = await setup(
    {
      "Cargo.toml": workspace(["a", "b"]),
      "a/Cargo.toml": pkg("a"),
      "b/Cargo.toml": pkg("b"),
      "a/.config/nextest.toml": "",
    },
    { test: job([{ run: "cargo test --workspace", "working-directory": "a" }]) },
  );
  const hits = await nextestWorkflow(root);
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "."');
});

test("workflow nextest execution suppresses repository-level nextest advice", async () => {
  const root = await setup(
    {
      "Cargo.toml": workspace(["a", "b"]),
      "a/Cargo.toml": pkg("a"),
      "b/Cargo.toml": pkg("b"),
    },
    { test: job([{ run: "cargo nextest run --workspace" }]) },
  );
  const hits = await findings(root, "prefer-nextest-for-heavy-rust-tests");
  expect(hits.some((f) => f.scope === "repository")).toBe(false);
});

test("single glob expands before the root repository heavy-workspace decision", async () => {
  const root = await setup({
    "Cargo.toml": workspace(["crates/*"]),
    "crates/a/Cargo.toml": pkg("a"),
    "crates/b/Cargo.toml": pkg("b"),
  });
  const hits = await findings(root, "prefer-nextest-for-heavy-rust-tests");
  expect(hits.some((f) => f.scope === "repository")).toBe(true);
});

test("declared globs retain hidden/fixture members, and missing matched manifests stay unknown", async () => {
  const root = await setup({
    "Cargo.toml": workspace(["crates/*"]),
    "crates/.hidden/Cargo.toml": pkg("hidden"),
    "crates/fixtures/Cargo.toml": pkg("fixtures"),
  });
  expect((await members(root, "."))?.packages.map((p) => p.directory)).toEqual([
    "crates/.hidden",
    "crates/fixtures",
  ]);
  const invalid = await setup({
    "Cargo.toml": workspace(["crates/*"]),
    "crates/a/Cargo.toml": pkg("a"),
    "crates/missing/.keep": "",
  });
  expect(await members(invalid, ".")).toBeUndefined();
});

test("local path dependencies become members, including inherited and transitive paths", async () => {
  const root = await setup({
    "Cargo.toml": `${workspace(["crates/a"])}\n[workspace.dependencies]\naux={path="crates/aux"}\n`,
    "crates/a/Cargo.toml": `${pkg("a", false)}\n[dependencies]\naux.workspace=true\n`,
    "crates/aux/Cargo.toml": `${pkg("aux", false)}\n[dependencies]\nleaf={path="../leaf"}\n`,
    "crates/leaf/Cargo.toml": pkg("leaf"),
  });
  const resolved = await members(root, "crates/leaf");
  expect(resolved?.directory).toBe(".");
  expect(resolved?.packages.map((p) => p.directory)).toEqual([
    "crates/a",
    "crates/aux",
    "crates/leaf",
  ]);
});

test("unused workspace path definitions do not create phantom members", async () => {
  const root = await setup({
    "Cargo.toml": `${workspace(["a"])}\n[workspace.dependencies]\nunused={path="unlisted"}\n`,
    "a/Cargo.toml": pkg("a"),
    "unlisted/Cargo.toml": pkg("unlisted"),
  });
  expect((await members(root, "."))?.packages.map((p) => p.directory)).toEqual(["a"]);
  expect(await members(root, "unlisted")).toBeUndefined();
});

test("package.workspace can point to a sibling root, but must agree with membership", async () => {
  const root = await setup({
    "ws/Cargo.toml": workspace(["../member"]),
    "member/Cargo.toml": '[package]\nname="member"\nversion="0.1.0"\nworkspace="../ws"\n',
    "other/Cargo.toml": '[package]\nname="other"\nversion="0.1.0"\nworkspace="../ws"\n',
  });
  expect((await members(root, "member"))?.directory).toBe("ws");
  expect(await members(root, "other")).toBeUndefined();
});

test("a nested standalone workspace does not inherit its ancestor's adoption", async () => {
  const root = await setup(
    {
      "Cargo.toml": workspace(["a"]),
      "a/Cargo.toml": pkg("a"),
      ".config/nextest.toml": "",
      "nested/Cargo.toml": `${pkg("nested")}\n[workspace]\n`,
    },
    { nested: job([{ run: "cargo test --workspace", "working-directory": "nested" }]) },
  );
  const hits = await nextestWorkflow(root);
  expect(hits).toHaveLength(1);
  expect(hits[0]?.message).toContain('project "nested"');
});

test("cargo shear at a member covers its workspace, but machete only covers its directory tree", async () => {
  for (const checker of ["cargo shear --deny-warnings", "cargo machete"]) {
    const root = await setup(
      { "Cargo.toml": workspace(["a", "b"]), "a/Cargo.toml": pkg("a"), "b/Cargo.toml": pkg("b") },
      { audit: job([{ run: checker, "working-directory": "a" }]) },
    );
    const hits = await findings(root);
    expect(hits).toHaveLength(checker.includes("shear") ? 0 : 1);
    if (hits.length) {
      expect(hits[0]?.aiHandoff).toContain("b/Cargo.toml");
      expect(hits[0]?.aiHandoff).not.toContain("at a/Cargo.toml");
    }
  }
});

test("recursive root machete legitimately covers independent descendant workspaces", async () => {
  const root = await setup(
    { "a/Cargo.toml": `${pkg("a")}\n[workspace]\n`, "b/Cargo.toml": `${pkg("b")}\n[workspace]\n` },
    {
      a: job([{ run: "cargo build", "working-directory": "a" }]),
      b: job([{ run: "cargo build", "working-directory": "b" }]),
      audit: job([{ run: "cargo machete" }]),
    },
  );
  expect(await findings(root)).toEqual([]);
});

test("the default cargo-machete action covers the checkout, independent of run cwd defaults", async () => {
  const root = await setup(
    { "child/Cargo.toml": pkg("child") },
    {
      child: job([{ run: "cargo build", "working-directory": "child" }]),
      audit: job([{ uses: "bnjbvr/cargo-machete@main" }], {
        defaults: { run: { "working-directory": "other" } },
      }),
    },
  );
  expect(await findings(root)).toEqual([]);
});

test("explicit machete paths do not cover siblings", async () => {
  const root = await setup(
    { "a/Cargo.toml": pkg("a"), "b/Cargo.toml": pkg("b") },
    {
      builds: job([
        { run: "cargo build --manifest-path a/Cargo.toml" },
        { run: "cargo build --manifest-path b/Cargo.toml" },
      ]),
      audit: job([{ run: "cargo machete a" }]),
    },
  );
  expect((await findings(root)).map((f) => f.location.path)).toEqual(["b/Cargo.toml"]);
});

test.each([
  "echo 'cargo shear'",
  "printf '%s' 'cargo machete'",
  "# cargo udeps\ntrue",
  "cargo install cargo-shear --locked",
])("printed or installed checks do not establish execution: %s", async (command) => {
  const root = await setup({ "Cargo.toml": pkg("root") }, { check: job([{ run: command }]) });
  expect(await findings(root)).toHaveLength(1);
});

test("member package metadata does not exempt sibling dependencies", async () => {
  const root = await setup({
    "Cargo.toml": workspace(["a", "b"]),
    "a/Cargo.toml": `${pkg("a")}\n[package.metadata.cargo-shear]\nignored=["serde"]\n`,
    "b/Cargo.toml": pkg("b"),
  });
  const hits = await findings(root);
  expect(hits).toHaveLength(1);
  expect(hits[0]?.aiHandoff).toContain("b/Cargo.toml");
  expect(hits[0]?.aiHandoff).not.toContain("at a/Cargo.toml");
});

test("workspace metadata config applies to all its members, not an independent workspace", async () => {
  const root = await setup(
    {
      "Cargo.toml": `${workspace(["a"])}\n[workspace.metadata.cargo-shear]\nignored=["serde"]\n`,
      "a/Cargo.toml": pkg("a"),
      "independent/Cargo.toml": `${pkg("independent")}\n[workspace]\n`,
    },
    { check: job([{ run: "cargo build", "working-directory": "independent" }]) },
  );
  expect((await findings(root)).map((f) => f.location.path)).toEqual(["independent/Cargo.toml"]);
});

test("unreferenced nested Cargo manifests are not recursively discovered", async () => {
  const root = await setup({ "unrelated/Cargo.toml": pkg("unrelated") });
  expect(await findings(root)).toEqual([]);
});

test.each([
  workspace(["missing"]),
  workspace(["a"], 'exclude=["a*"]\n'),
  "[workspace]\nmembers={a=true}\n",
  '[workspace]\nmembers=["a"]\nmembers=["b"]\n',
])("invalid or unsupported membership stays unclassified: %s", async (config) => {
  const root = await setup(
    { "Cargo.toml": config, "a/Cargo.toml": pkg("a"), "b/Cargo.toml": pkg("b") },
    { check: job([{ run: "cargo test --workspace", "working-directory": "a" }]) },
  );
  expect(await members(root, "a")).toBeUndefined();
  expect(await nextestWorkflow(root)).toEqual([]);
  expect(await findings(root)).toEqual([]);
});

test("external member manifest links cannot supply dependency or adoption evidence", async () => {
  const outside = await setup({ "Cargo.toml": pkg("outside") });
  const root = await setup({ "Cargo.toml": workspace(["linked"]), "linked/.keep": "" });
  await symlink(path.join(outside, "Cargo.toml"), path.join(root, "linked/Cargo.toml"));
  expect(await members(root, ".")).toBeUndefined();
  expect(await findings(root)).toEqual([]);
});

test("the shared owner API rejects outside paths even without a workflow caller", async () => {
  const outside = await setup({ "Cargo.toml": pkg("outside") });
  const root = await setup({});
  const index = cargoProjectIndex(new RepositoryScanContext(root, []));
  expect(await index.resolve(path.relative(root, outside))).toBeUndefined();
  expect(await index.manifest(path.relative(root, outside))).toBeUndefined();
});

test("an unrelated linked nextest config cannot hide a child dependency-audit candidate", async () => {
  const outside = await setup({ "nextest.toml": "" });
  const root = await setup(
    { "child/Cargo.toml": pkg("child") },
    { child: job([{ run: "cargo build", "working-directory": "child" }]) },
  );
  await symlink(path.join(outside, "nextest.toml"), path.join(root, "child/nextest.toml"));
  expect((await findings(root)).map((f) => f.location.path)).toEqual(["child/Cargo.toml"]);
});

test("unknown audit coverage is not turned into a missing-check claim", async () => {
  const root = await setup(
    { "Cargo.toml": pkg("root") },
    { audit: job([{ run: "cargo shear --manifest-path $MANIFEST" }]) },
  );
  expect(await findings(root)).toEqual([]);
});
