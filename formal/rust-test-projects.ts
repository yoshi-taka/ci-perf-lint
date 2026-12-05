/** Bounded project-local nextest decision model, not Cargo workspace resolution. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { stringify } from "yaml";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const c = new api.Context("rust_test_projects");
  const { Bool, And, Or, Not, If, Solver } = c;
  const root = Bool.const("root_nextest");
  const child = Bool.const("child_nextest");
  const selectedChild = Bool.const("selected_child");
  const heavy = Bool.const("heavy");
  const job = Bool.const("job_nextest");
  const known = Bool.const("known_context");
  const target = Bool.const("explicit_target");
  const adoption = If(selectedChild, child, root);
  const emitted = And(known, heavy, Not(target), Not(job), Not(adoption));
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(known, heavy, Not(target), Not(job), selectedChild, root, Not(child), emitted);
  assert.equal(await solver.check(), "sat", "child positive exists despite unrelated root adoption");
  solver.reset();
  solver.add(adoption, emitted);
  assert.equal(await solver.check(), "unsat", "owner-local adoption cannot yield advice");
  solver.reset();
  solver.add(Or(Not(known), target), emitted);
  assert.equal(await solver.check(), "unsat", "unknown or target-specific paths abstain");
  solver.reset();
  const borrowed = And(known, heavy, Not(target), Not(job), Not(root));
  solver.add(emitted.neq(borrowed));
  assert.equal(await solver.check(), "sat", "root-only adoption mutant detected");
  solver.reset();
  const missingGate = And(heavy, Not(job), Not(adoption));
  solver.add(emitted.neq(missingGate));
  assert.equal(await solver.check(), "sat", "missing context/target gates mutant detected");
  console.log("Z3: positive SAT; two violations UNSAT; two mutants SAT.");
} finally {
  await killThreads(api.em);
}

const sandbox = await mkdtemp(path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-rust-test-projects-"));
const manifest = '[package]\nname="app"\nversion="0.1.0"\n[workspace]\nmembers=["."]\n';
try {
  for (let mask = 0; mask < 256; mask++) {
    const rootAdopted = Boolean(mask & 1), childAdopted = Boolean(mask & 2);
    const child = Boolean(mask & 4), heavy = Boolean(mask & 8);
    const jobAdopted = Boolean(mask & 16), known = Boolean(mask & 32);
    const viaManifest = Boolean(mask & 64), target = Boolean(mask & 128);
    const selected = child ? "child" : ".";
    const args = `${heavy ? " --workspace" : ""}${target ? " --target wasm32-wasip1" : ""}`;
    const work = viaManifest
      ? { run: `cargo test${args} --manifest-path ${known ? `${selected}/Cargo.toml` : "$MANIFEST"}` }
      : { run: `cargo test${args}`, "working-directory": known ? selected : "${{ matrix.path }}" };
    const jobs = { check: { "runs-on": "ubuntu-latest", steps: [
      { uses: "actions/checkout@v4" },
      ...(jobAdopted ? [{ run: "cargo install cargo-nextest --locked" }] : []), work,
    ] } };
    const root = path.join(sandbox, String(mask));
    const files: Record<string, string> = {
      "Cargo.toml": manifest, "src/lib.rs": "",
      "child/Cargo.toml": manifest, "child/src/lib.rs": "",
      ".github/workflows/ci.yml": stringify({ on: "push", jobs }),
    };
    if (rootAdopted) files[".config/nextest.toml"] = "";
    if (childAdopted) files["child/.config/nextest.toml"] = "";
    for (const [filename, content] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content);
    }
    const report = await analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
    const actual = report.findings.some((f) => f.ruleId === "prefer-nextest-for-heavy-rust-tests" && f.scope !== "repository");
    assert.equal(actual, known && heavy && !target && !jobAdopted && !(child ? childAdopted : rootAdopted), `mask=${mask}`);
  }
  console.log("Analyzer: 256 owner/adoption/context/selector/target/heaviness cases matched.");
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
