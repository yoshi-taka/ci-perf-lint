/** Finite installer/inheritance/env/order model, not a shell or TOML proof. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const c = new api.Context("hatch_workflow_context");
  const { Int, Bool, And, Or, Not, If, Solver } = c;
  // File: 0 inherit/absent, 1 pip, 2 uv, 3 unknown.
  // Env: 0 absent, 1 empty (file fallback), 2 uv path, 3 unknown.
  const file = Int.const("selected_installer");
  const env = Int.const("step_env");
  const base = Bool.const("default_uv");
  const detached = Bool.const("detached");
  const root = Bool.const("unrelated_root_uv");
  const otherJob = Bool.const("other_job_uv");
  const write = Bool.const("runtime_write");
  const before = Bool.const("write_before_work");
  const effectiveEnv = If(env.neq(0), env, If(And(write, before), 3, 0));
  const uv = If(file.eq(0), And(Not(detached), base), file.eq(2));
  const emitted = And(effectiveEnv.neq(2), effectiveEnv.neq(3), file.neq(3), Not(uv));
  const solver = new Solver();
  solver.set("timeout", 10000);
  const reset = () => {
    solver.reset();
    solver.add(file.ge(0), file.le(3), env.ge(0), env.le(3));
  };
  reset();
  solver.add(file.eq(0), detached, base, env.eq(0), Not(write), emitted);
  assert.equal(await solver.check(), "sat", "detached pip positive exists");
  reset();
  solver.add(env.eq(2), emitted);
  assert.equal(await solver.check(), "unsat", "uv path cannot yield missing-installer advice");
  reset();
  solver.add(file.eq(0), Not(detached), base, emitted);
  assert.equal(await solver.check(), "unsat", "inherited uv cannot yield advice");
  reset();
  solver.add(file.eq(1), env.eq(0), write, Not(before), Not(emitted));
  assert.equal(await solver.check(), "unsat", "future write cannot exempt earlier pip work");
  reset();
  solver.add(emitted.neq(And(emitted, Not(Or(root, otherJob)))));
  assert.equal(await solver.check(), "sat", "cross-project/job borrowing mutant detected");
  reset();
  const wrongInheritance = If(file.eq(0), base, file.eq(2));
  solver.add(emitted.neq(And(effectiveEnv.neq(2), effectiveEnv.neq(3), file.neq(3), Not(wrongInheritance))));
  assert.equal(await solver.check(), "sat", "detached-inherits-default mutant detected");
  reset();
  const futureEnv = If(env.neq(0), env, If(write, 3, 0));
  solver.add(emitted.neq(And(futureEnv.neq(2), futureEnv.neq(3), file.neq(3), Not(uv))));
  assert.equal(await solver.check(), "sat", "future-env-write mutant detected");
  console.log("Z3: positive SAT; three violations UNSAT; three mutants SAT.");
} finally {
  await killThreads(api.em);
}

const sandbox = await mkdtemp(path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-hatch-context-model-"));
const uvKey = "HATCH_ENV_TYPE_VIRTUAL_UV_PATH";
try {
  for (let mask = 0; mask < 1024; mask++) {
    const file = mask & 3, env = (mask >> 2) & 3;
    const base = Boolean(mask & 16), detached = Boolean(mask & 32);
    const rootUv = Boolean(mask & 64), otherJobUv = Boolean(mask & 128);
    const write = Boolean(mask & 256), before = Boolean(mask & 512);
    const work = { run: "hatch run work:lint", "working-directory": "child",
      ...(env ? { env: { [uvKey]: [undefined, "", "uv", "${{ inputs.uv }}"][env] } } : {}) };
    const configure = { run: `echo "${uvKey}=$UV" >> "$GITHUB_ENV"` };
    const jobs = {
      check: { "runs-on": "ubuntu-latest", steps: [{ uses: "actions/checkout@v4" },
        ...(write && before ? [configure] : []), work, ...(write && !before ? [configure] : [])] },
      other: { "runs-on": "ubuntu-latest", env: { [uvKey]: otherJobUv ? "uv" : "" },
        steps: [{ run: "echo unrelated" }] },
    };
    const root = path.join(sandbox, String(mask));
    const files = {
      ".github/workflows/ci.yml": stringify({ on: "push", jobs }),
      "pyproject.toml": `[project]\nname="root"\n[tool.hatch.envs.default]\ninstaller="${rootUv ? "uv" : "pip"}"\n`,
      "child/pyproject.toml": `[project]\nname="child"\n[tool.hatch.envs.default]\ninstaller="${base ? "uv" : "pip"}"\n[tool.hatch.envs.work]\ndetached=${detached}\n${file ? `installer="${[undefined, "pip", "uv", "unsupported"][file]}"\n` : ""}`,
    };
    for (const [filename, content] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content);
    }
    const report = await analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
    const actual = report.findings.some((f) => f.ruleId === "hatch-without-uv-installer" &&
      f.scope !== "repository" && f.message.includes('Job "check"'));
    const effectiveEnv = env || (write && before ? 3 : 0);
    const uv = file ? file === 2 : !detached && base;
    assert.equal(actual, effectiveEnv !== 2 && effectiveEnv !== 3 && file !== 3 && !uv, `mask=${mask}`);
  }
  console.log("Analyzer: 1024 installer/inheritance/env/order/isolation combinations matched.");
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
