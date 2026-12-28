/** Bounded two-step/job-isolation model; supported literal config/env only. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const c = new api.Context("pdm_workflow_context");
  const { Int, Bool, And, Or, Not, If, Solver } = c;
  // 0 unset/absent, 1 false, 2 true, 3 unknown.
  const file = Int.const("local_file");
  const env = Int.const("effective_env");
  const before = Bool.const("global_enable_before_work");
  const after = Bool.const("global_enable_after_work");
  const root = Bool.const("root_project_enabled");
  const otherJob = Bool.const("other_job_enabled");
  const known = And(file.neq(3), env.neq(3));
  const enabled = If(env.neq(0), env.eq(2), If(file.eq(0), before, file.eq(2)));
  const emitted = And(known, Not(enabled));
  const solver = new Solver();
  solver.set("timeout", 10000);
  const reset = () => {
    solver.reset();
    solver.add(file.ge(0), file.le(3), env.ge(0), env.le(3));
  };
  reset();
  solver.add(file.eq(2), env.eq(1), emitted);
  assert.equal(await solver.check(), "sat", "explicit disabled env positive exists");
  reset();
  solver.add(file.eq(2), env.eq(1), Not(emitted));
  assert.equal(await solver.check(), "unsat", "file cannot override explicit false env");
  reset();
  solver.add(file.eq(0), env.eq(0), Not(before), after, Not(emitted));
  assert.equal(await solver.check(), "unsat", "later enable cannot exempt earlier work");
  reset();
  const borrowed = And(known, Not(Or(enabled, root, otherJob, after)));
  solver.add(emitted.neq(borrowed));
  assert.equal(await solver.check(), "sat", "borrowed/future adoption mutant detected");
  reset();
  const fileFirst = If(file.neq(0), file.eq(2), If(env.neq(0), env.eq(2), before));
  solver.add(emitted.neq(And(known, Not(fileFirst))));
  assert.equal(await solver.check(), "sat", "wrong env precedence mutant detected");
  console.log("Z3: positive SAT; precedence/order violations UNSAT; two mutants SAT.");
} finally {
  await killThreads(api.em);
}

const sandbox = await mkdtemp(path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-pdm-context-model-"));
try {
  for (let mask = 0; mask < 256; mask++) {
    const file = mask & 3;
    const env = (mask >> 2) & 3;
    const rootEnabled = Boolean(mask & 16);
    const otherJobEnabled = Boolean(mask & 32);
    const globalEnabled = Boolean(mask & 64);
    const before = Boolean(mask & 128);
    const work = {
      run: "pdm install", "working-directory": "backend",
      ...(env ? { env: { PDM_USE_UV: [undefined, "false", "true", "${{ inputs.uv }}"][env] } } : {}),
    };
    const configure = { run: "pdm config use_uv true" };
    const steps = [{ uses: "actions/checkout@v4" },
      ...(globalEnabled && before ? [configure] : []), work,
      ...(globalEnabled && !before ? [configure] : [])];
    const jobs = {
      check: { "runs-on": "ubuntu-latest", steps },
      other: { "runs-on": "ubuntu-latest",
        steps: otherJobEnabled ? [configure] : [{ run: "echo done" }] },
    };
    const files: Record<string, string> = {
      ".github/workflows/ci.yml": stringify({ name: "ci", on: "push", jobs }),
      "pyproject.toml": '[project]\nname="root"\nrequires-python=">=3.12"\n',
      "pdm.toml": `use_uv=${rootEnabled}\n`,
      "backend/pyproject.toml": '[project]\nname="backend"\nrequires-python=">=3.12"\n',
    };
    if (file) files["backend/pdm.toml"] =
      file === 3 ? 'use_uv="unknown"\n' : `use_uv=${file === 2}\n`;
    const root = path.join(sandbox, String(mask));
    for (const [filename, content] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content);
    }
    const report = await analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
    const actual = report.findings.some((f) => f.ruleId === "pdm-without-use-uv" &&
      f.scope !== "repository" && f.message.includes('Job "check"'));
    const enabled = env ? env === 2 : file ? file === 2 : globalEnabled && before;
    assert.equal(actual, file !== 3 && env !== 3 && !enabled, `mask=${mask}`);
  }
  console.log("Analyzer: 256 config/env/order/job-isolation combinations matched.");
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
