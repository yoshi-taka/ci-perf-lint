/** Finite project ownership/eligibility model; not TOML or environment inheritance. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const c = new api.Context("python_installer_workspaces");
  const { Bool, And, Or, Not, Solver } = c;
  const declared = Bool.const("declared");
  const excluded = Bool.const("excluded");
  const use = Bool.const("local_use");
  const adopted = Bool.const("local_adopted");
  const rootAdopted = Bool.const("root_adopted");
  const siblingAdopted = Bool.const("sibling_adopted");
  const buildMetadata = Bool.const("build_metadata");
  const candidate = And(declared, Not(excluded), use, Not(adopted));
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(And(candidate, rootAdopted, siblingAdopted));
  assert.equal(await solver.check(), "sat", "child positive survives unrelated adoption");
  solver.reset();
  solver.add(And(candidate, Or(Not(declared), excluded, Not(use), adopted)));
  assert.equal(await solver.check(), "unsat", "local eligibility required");
  solver.reset();
  solver.add(candidate.neq(And(declared, Not(excluded), use, Not(Or(adopted, rootAdopted, siblingAdopted)))));
  assert.equal(await solver.check(), "sat", "borrowed adoption mutant detected");
  solver.reset();
  solver.add(candidate.neq(And(declared, use, Not(adopted))));
  assert.equal(await solver.check(), "sat", "ignored exclusion mutant detected");
  solver.reset();
  solver.add(candidate.neq(And(declared, Not(excluded), Or(use, buildMetadata), Not(adopted))));
  assert.equal(await solver.check(), "sat", "build-only usage mutant detected");
  console.log("Z3: positive SAT, local eligibility violation UNSAT, three mutants SAT.");
} finally {
  await killThreads(api.em);
}

const sandbox = await mkdtemp(path.join(
  process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-python-installer-model-",
));
try {
  for (let mask = 0; mask < 256; mask++) {
    const declared = Boolean(mask & 1);
    const excluded = Boolean(mask & 2);
    const hatchUse = Boolean(mask & 4);
    const hatchAdopted = Boolean(mask & 8);
    const pdmUse = Boolean(mask & 16);
    const pdmAdopted = Boolean(mask & 32);
    const rootAdopted = Boolean(mask & 64);
    const siblingAdopted = Boolean(mask & 128);
    const project = (name: string) => `[project]\nname="${name}"\nrequires-python=">=3.12"\n`;
    const hatch = (use: boolean, adopted: boolean) => use
      ? `[tool.hatch.envs.default]\n${adopted ? 'installer="uv"\n' : "dependencies=[]\n"}` : "";
    const files: Record<string, string> = {
      "pyproject.toml": project("root") +
        `[tool.uv.workspace]\nmembers=["packages/sibling"${declared ? ',"packages/app"' : ""}]\nexclude=${excluded ? '["packages/app"]' : "[]"}\n` +
        hatch(true, rootAdopted),
      "pdm.toml": `use_uv=${rootAdopted}\n`,
      "packages/app/pyproject.toml": project("app") +
        '[tool.hatch.build.targets.wheel]\npackages=["app"]\n' + hatch(hatchUse, hatchAdopted),
      "packages/sibling/pyproject.toml": project("sibling") + hatch(true, siblingAdopted),
      "packages/sibling/pdm.toml": `use_uv=${siblingAdopted}\n`,
    };
    if (pdmUse) files["packages/app/pdm.toml"] = `use_uv=${pdmAdopted}\n`;
    const root = path.join(sandbox, String(mask));
    for (const [filename, text] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, text);
    }
    const report = await analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
    const childFinding = (ruleId: string) => report.findings.some((f) =>
      f.scope === "repository" && f.ruleId === ruleId && f.location.path.startsWith("packages/app/"));
    assert.equal(childFinding("hatch-without-uv-installer"), declared && !excluded && hatchUse && !hatchAdopted, `Hatch mask=${mask}`);
    assert.equal(childFinding("pdm-without-use-uv"), declared && !excluded && pdmUse && !pdmAdopted, `PDM mask=${mask}`);
  }
  console.log("Analyzer: 256 inputs / 512 installer decisions matched.");
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
