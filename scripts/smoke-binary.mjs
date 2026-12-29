// Exercise the packaged executable, including native paths with spaces.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const bin = resolve(process.argv[2]);
const version = process.argv[3] ?? execFileSync(process.execPath, ["scripts/release-version.mjs", "get"], {
  encoding: "utf8",
}).trim();
function run(...args) {
  return execFileSync(bin, args, { encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
}
assert.equal(run("--version").trim(), version);
run(".", "--workflow-only", "--format", "text");
const root = mkdtempSync(join(tmpdir(), "ci-perf smoke "));
try {
  mkdirSync(join(root, "ci", "nested"), { recursive: true });
  writeFileSync(join(root, ".gitlab-ci.yml"), "include: ci/first.yml\n");
  writeFileSync(join(root, "ci", "first.yml"), "include: /ci/nested/build.yml\ntest:\n  script: npm test\n");
  writeFileSync(join(root, "ci", "nested", "build.yml"), "build:\n  script: docker build --no-cache .\n");
  const report = JSON.parse(run(root, "--mode", "exploratory", "--format", "json", "--exit-zero"));
  assert.equal(report.workflowCount, 3, "expected both nested GitLab includes");
  assert.ok(report.findings.some(f => f.ruleId === "docker-build-cache-disabled-in-ci"),
    "expected a diagnostic from the nested file");
  mkdirSync(join(root, "packages", "app"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({private: true, workspaces: ["packages/*"]}));
  writeFileSync(join(root, "packages", "app", "package.json"),
    JSON.stringify({name: "app", devDependencies: {typescript: "5.8.5"}}));
  const workspace = JSON.parse(run(root, "--mode", "exploratory", "--format", "json", "--exit-zero"));
  assert.ok(workspace.findings.some(f => f.ruleId === "prefer-typescript-7-native-compiler" &&
    f.location.path === "packages/app/package.json"), "expected a workspace manifest diagnostic");

  // Cross a rule batch boundary, interleaving parse failures and valid jobs.
  const repo = join(root, "parallel");
  const workflows = join(repo, ".github", "workflows");
  mkdirSync(workflows, { recursive: true });
  for (let i = 0; i < 37; i++) {
    const trigger = i % 2 ? "workflow_dispatch" : "push";
    writeFileSync(join(workflows, `${i}.yml`), i === 3 || i === 19 ? "[broken\n" :
      `on: ${trigger}\njobs:\n  job${i}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm install -g npm\n      - run: npm ci\n`);
  }
  function scan(threads) {
    const child = spawnSync(bin, [repo, "--workflow-only", "--format", "json", "--exit-zero"], {
      env: { ...process.env, BLOOD_THREADS: String(threads) },
      encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    const result = JSON.parse(child.stdout);
    delete result.scannedAt;
    return { result, warnings: child.stderr };
  }
  const serial = scan(1);
  assert.equal(serial.result.workflowCount, 35);
  assert.match(serial.warnings, /19\.yml[\s\S]*3\.yml/);
  assert.ok(serial.result.findings.some(f => f.ruleId === "unnecessary-npm-global-upgrade-before-npm-install"));
  assert.deepEqual(scan(4), serial, "parallel scan changed the report or its order");
} finally {
  rmSync(root, { recursive: true, force: true });
}
