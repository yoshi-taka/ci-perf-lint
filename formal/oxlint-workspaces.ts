/** Optional finite local ownership/prerequisite model, plus analyzer comparisons.
 * Exact stable versions; no proof of shell parsing, ranges or installed resolution.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const c = new api.Context("oxlint_workspace");
  const { Bool, And, Or, Not, Solver } = c;
  const rootLint = Bool.const("root_lint");
  const oxlint = Bool.const("local_oxlint");
  const backend = Bool.const("local_backend_declared");
  const backend7 = Bool.const("local_backend7");
  const ts7 = Bool.const("local_ts7");
  const tsrs = Bool.const("local_tsrs");
  const rootTsrs = Bool.const("root_tsrs");
  const scriptAdopted = Bool.const("local_script_adopted");
  const current = Bool.const("local_oxlint_current");
  const tsrsDetection = Bool.const("local_oxlint_detects_tsrs");
  const noEmit = Bool.const("local_no_emit");
  const scoped = Bool.const("local_scope");
  const rootReady = Bool.const("root_ready");
  const gate = Or(rootLint, oxlint, backend, tsrs);
  const candidate = And(backend, Or(backend7, ts7), Not(tsrs), Not(scriptAdopted));
  const emitted = And(gate, candidate);
  const check = And(gate, oxlint, noEmit, scoped);
  const ready = And(current, Or(And(backend, backend7), And(tsrs, tsrsDetection)), ts7);
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(And(candidate, Not(rootLint), backend7));
  assert.equal(await solver.check(), "sat", "non-vacuous child-only positive");
  solver.reset();
  solver.add(emitted.neq(candidate));
  assert.equal(await solver.check(), "unsat", "candidate survives lint gate");
  solver.reset();
  solver.add(And(check, Not(And(oxlint, noEmit, scoped))));
  assert.equal(await solver.check(), "unsat", "check requires local no-emit scope");
  solver.reset();
  solver.add(And(check, Not(backend7), tsrs, Not(tsrsDetection), ready));
  assert.equal(await solver.check(), "unsat", "tsrs alone needs auto-detection support");
  solver.reset();
  const borrowedAdoption = And(gate, backend, Or(backend7, ts7), Not(Or(tsrs, rootTsrs)), Not(scriptAdopted));
  solver.add(emitted.neq(borrowedAdoption));
  assert.equal(await solver.check(), "sat", "borrowed root adoption mutant detected");
  solver.reset();
  solver.add(And(check, ready).neq(And(check, rootReady)));
  assert.equal(await solver.check(), "sat", "borrowed root readiness mutant detected");
  solver.reset();
  solver.add(And(candidate, Not(And(rootLint, candidate))));
  assert.equal(await solver.check(), "sat", "root-only gate mutant detected");
  console.log("Z3: child positive SAT; local gate/scope violations UNSAT; ownership mutants SAT.");
} finally {
  await killThreads(api.em);
}

const tsrsId = "prefer-tsrs-over-tsgolint";
const checkId = "prefer-oxlint-type-check-over-tsc";
const sandbox = await mkdtemp(
  path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-oxlint-model-"),
);
const rootStack = { oxlint: "1.95.0", "oxlint-tsgolint": "7.0.2003", typescript: "7.0.2" };
let cases = 0;
try {
  for (let mask = 0; mask < 256; mask++) {
    const ownOxlint = Boolean(mask & 1);
    const backend7 = Boolean(mask & 2);
    const ts7 = Boolean(mask & 4);
    const adopted = Boolean(mask & 8);
    const rootAdopted = Boolean(mask & 16);
    const current = Boolean(mask & 32);
    const noEmit = Boolean(mask & 64);
    const localScope = Boolean(mask & 128);
    const root = path.join(sandbox, String(mask));
    const files = {
      "package.json": {
        workspaces: ["packages/*"],
        devDependencies: { ...rootStack, ...(rootAdopted ? { tsrs: "0.23.0" } : {}) },
      },
      "packages/app/package.json": {
        devDependencies: {
          ...(ownOxlint ? { oxlint: current ? "1.95.0" : "1.75.0" } : {}),
          "oxlint-tsgolint": backend7 ? "7.0.2003" : "0.24.0",
          typescript: ts7 ? "7.0.2" : "6.0.3",
          ...(adopted ? { tsrs: "0.23.0" } : {}),
        },
        scripts: { check: `${localScope ? "" : "cd ../other && "}tsc ${noEmit ? "--noEmit" : "-b"}` },
      },
      "packages/sibling/package.json": {
        devDependencies: { ...rootStack, tsrs: "0.23.0" },
      },
    };
    for (const [filename, content] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, JSON.stringify(content));
    }
    const report = await analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
    const findings = report.findings.filter((f) => [tsrsId, checkId].includes(f.ruleId));
    const expected = [];
    if (!rootAdopted) expected.push(`${tsrsId}:package.json`);
    if (!adopted && (backend7 || ts7)) expected.push(`${tsrsId}:packages/app/package.json`);
    if (ownOxlint && noEmit && localScope) expected.push(`${checkId}:packages/app/package.json`);
    assert.deepEqual(findings.map((f) => `${f.ruleId}:${f.location.path}`).sort(), expected.sort(), `mask ${mask}`);
    const check = findings.find((f) => f.ruleId === checkId);
    if (check) assert.equal(check.suggestion.includes("already meet"), (backend7 || (adopted && current)) && ts7);
    assert(findings.every((f) => f.severity === "warning"));
    cases++;
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
console.log(`Analyzer agrees on ${cases} local/root adoption, prerequisite and no-emit cases.`);
