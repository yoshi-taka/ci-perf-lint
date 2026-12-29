// bun scripts/parity/run.ts TS_ROOT BLOOD_BINARY RESULTS_DIR [CORPUS_DIR]
import { mkdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const [source, binary, output, projects] = process.argv.slice(2);
if (!source || !binary || !output) throw Error("Expected: TS_ROOT BLOOD_BINARY RESULTS_DIR [CORPUS_DIR]");
const root = realpathSync(source),
  exe = realpathSync(binary),
  out = resolve(output);
const version = (await Bun.file(join(root, "package.json")).json()).version;
if (version !== "1.7.0") throw Error(`Expected TypeScript 1.7.0 at 9219b1a, got ${version}`);
const env = { ...process.env };
for (const key of [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GITHUB_ACTIONS",
  "CI_PERF_LINT_DUMP_STATE",
  "CI_PERF_LINT_TIMING",
  "PROJECT",
  "RULE",
])
  delete env[key];
mkdirSync(out, { recursive: true });
mkdirSync(join(tmpdir(), "opencode"), { recursive: true });
const suites = ["pairs", "inner-loop", "mutate", "shell", "versions", "docker", "cross-ci", "yaml", "source"];
if (projects) suites.push("oss");
const failed = [];
for (const suite of suites) {
  const args = [root, exe];
  if (["pairs", "mutate", "oss"].includes(suite)) args.push(join(out, suite));
  if (suite === "oss") args.push(realpathSync(projects!));
  const p = Bun.spawn([process.execPath, join(import.meta.dir, suite + ".ts"), ...args], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exit, stdout, stderr] = await Promise.all([
    p.exited,
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ]);
  await Bun.write(join(out, suite + ".log"), stdout + stderr);
  console.log(suite, exit, stdout.trim().split("\n").at(-1)?.slice(0, 240), stderr.slice(-120));
  if (exit || p.signalCode) failed.push(suite);
}
if (failed.length) {
  console.error("Review differences or execution failures:", failed.join(", "));
  process.exitCode = 1;
}
