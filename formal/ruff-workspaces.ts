/** Finite local-evidence model. No proof of full TOML or runtime adoption. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const c = new api.Context("ruff_workspace");
  const { Bool, And, Or, Not, Solver } = c;
  const declared = Bool.const("declared");
  const excluded = Bool.const("excluded");
  const tool = Bool.const("local_tool");
  const ruff = Bool.const("local_ruff");
  const config = Bool.const("local_standalone_config");
  const rootRuff = Bool.const("root_ruff");
  const siblingRuff = Bool.const("sibling_ruff");
  const blackProfile = Bool.const("isort_black_profile");
  const candidate = And(declared, Not(excluded), tool, Not(Or(ruff, config)));
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(And(candidate, rootRuff, siblingRuff));
  assert.equal(await solver.check(), "sat", "child positive survives unrelated Ruff");
  solver.reset();
  solver.add(And(candidate, Or(Not(declared), excluded, Not(tool), ruff, config)));
  assert.equal(await solver.check(), "unsat", "local eligibility required");
  solver.reset();
  solver.add(candidate.neq(And(declared, Not(excluded), tool, Not(Or(ruff, config, rootRuff, siblingRuff)))));
  assert.equal(await solver.check(), "sat", "borrowed adoption mutant detected");
  solver.reset();
  solver.add(candidate.neq(And(declared, tool, Not(Or(ruff, config)))));
  assert.equal(await solver.check(), "sat", "ignored exclusion mutant detected");
  solver.reset();
  solver.add(candidate.neq(And(declared, Not(excluded), Or(tool, blackProfile), Not(Or(ruff, config)))));
  assert.equal(await solver.check(), "sat", "isort profile treated as Black usage mutant detected");
  console.log("Z3: positive SAT; eligibility violation UNSAT; three mutants SAT.");
} finally {
  await killThreads(api.em);
}

const sandbox = await mkdtemp(path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-ruff-model-"));
try {
  for (let mask = 0; mask < 256; mask++) {
    const declared = Boolean(mask & 1);
    const excluded = Boolean(mask & 2);
    const black = Boolean(mask & 4);
    const isort = Boolean(mask & 8);
    const localRuff = Boolean(mask & 16);
    const rootRuff = Boolean(mask & 32);
    const siblingRuff = Boolean(mask & 64);
    const standalone = Boolean(mask & 128);
    const project = (name: string) => `[project]\nname="${name}"\nrequires-python=">=3.12"\n`;
    const style = (b: boolean, i: boolean, r: boolean) =>
      (b ? "[tool.black]\nline-length=88\n" : "") +
      (i ? '[tool.isort]\nprofile="black"\n' : "") +
      (r ? '[tool.ruff.lint]\nselect=["F"]\n' : "");
    const files: Record<string, string> = {
      "pyproject.toml": project("root") +
        `[tool.uv.workspace]\nmembers=["packages/sibling"${declared ? ',"packages/app"' : ""}]\nexclude=${excluded ? '["packages/app"]' : "[]"}\n` +
        style(true, true, rootRuff),
      "packages/app/pyproject.toml": project("app") + style(black, isort, localRuff),
      "packages/sibling/pyproject.toml": project("sibling") + style(true, true, siblingRuff),
    };
    if (standalone) files["packages/app/ruff.toml"] = "line-length=88\n";
    const root = path.join(sandbox, String(mask));
    for (const [filename, text] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, text);
    }
    const report = await analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
    const childFinding = (ruleId: string) => report.findings.some((f) =>
      f.scope === "repository" && f.ruleId === ruleId && f.location.path.startsWith("packages/app/"));
    const eligible = declared && !excluded && !localRuff && !standalone;
    assert.equal(childFinding("prefer-ruff-format-over-black"), eligible && black, `Black mask=${mask}`);
    assert.equal(childFinding("prefer-ruff-import-sorting-over-isort"), eligible && isort, `isort mask=${mask}`);
  }
  console.log("Analyzer: 256 inputs / 512 style decisions matched.");
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
