/** Finite membership/ownership model, not a proof of TOML or glob parsing. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const c = new api.Context("python_workspace");
  const { Bool, And, Or, Not, Solver } = c;
  const declared = Bool.const("declared");
  const excluded = Bool.const("excluded");
  const managed = Bool.const("managed");
  const old = Bool.const("local_old");
  const rootOld = Bool.const("root_old");
  const siblingOld = Bool.const("sibling_old");
  const eligible = And(declared, Not(excluded), managed);
  const emitted = And(eligible, old);
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(And(emitted, Not(rootOld), Not(siblingOld)));
  assert.equal(await solver.check(), "sat", "child-only positive exists");
  solver.reset();
  solver.add(And(emitted, Or(Not(declared), excluded, Not(managed), Not(old))));
  assert.equal(await solver.check(), "unsat", "no finding outside local eligibility");
  solver.reset();
  solver.add(emitted.neq(And(eligible, Or(old, rootOld, siblingOld))));
  assert.equal(await solver.check(), "sat", "borrowed version mutant detected");
  solver.reset();
  solver.add(emitted.neq(And(declared, managed, old)));
  assert.equal(await solver.check(), "sat", "ignored exclusion mutant detected");
  console.log("Z3: positive SAT, local eligibility violation UNSAT, two mutants SAT.");
} finally {
  await killThreads(api.em);
}

const sandbox = await mkdtemp(path.join(
  process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(),
  "apl-python-model-",
));
try {
  for (let mask = 0; mask < 64; mask++) {
    const declared = Boolean(mask & 1);
    const excluded = Boolean(mask & 2);
    const managed = Boolean(mask & 4);
    const old = Boolean(mask & 8);
    const rootOld = Boolean(mask & 16);
    const siblingOld = Boolean(mask & 32);
    const root = path.join(sandbox, String(mask));
    const project = (name: string, legacy: boolean) =>
      `[project]\nname="${name}"\nrequires-python="${legacy ? "==3.10.*" : ">=3.12"}"\n`;
    const files = {
      "pyproject.toml": project("root", rootOld) +
        `[tool.uv.workspace]\nmembers=["packages/sibling"${declared ? ',"packages/app"' : ""}]\nexclude=${excluded ? '["packages/app"]' : "[]"}\n`,
      "packages/app/pyproject.toml": project("app", old) + `[tool.uv]\nmanaged=${managed}\n`,
      "packages/sibling/pyproject.toml": project("sibling", siblingOld),
    };
    for (const [filename, text] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, text);
    }
    const report = await analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
    const actual = report.findings.some((f) =>
      f.ruleId === "prefer-python-3-11" && f.location.path === "packages/app/pyproject.toml");
    assert.equal(actual, declared && !excluded && managed && old, `mask=${mask}`);
  }
  console.log("Analyzer: all 64 finite ownership/membership combinations matched.");
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
