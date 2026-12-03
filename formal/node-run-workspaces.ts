/** Optional bounded gate/ownership model plus analyzer differential checks.
 * Root, candidate workspace and sibling; boolean scripts/declaration/hook evidence.
 * This does not model npm config precedence, arbitrary shell or Node compatibility.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const ctx = new api.Context("node_run_workspace");
  const { Bool, Solver, And, Or, Not } = ctx;
  const rootScripts = Bool.const("root_scripts");
  const declared = Bool.const("declared");
  const childCall = Bool.const("child_call");
  const localHook = Bool.const("local_hook");
  const rootHook = Bool.const("root_hook");
  const siblingHook = Bool.const("sibling_hook");
  // A call stored in scripts is itself script evidence; no gate outcome is assumed.
  const visibleChildCall = And(declared, childCall);
  const toolingGate = Or(rootScripts, visibleChildCall);
  const scriptGate = Or(rootScripts, visibleChildCall);
  const eligibleChildCall = And(visibleChildCall, Not(localHook));
  const emitted = And(toolingGate, scriptGate, eligibleChildCall);
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(And(eligibleChildCall, Not(rootScripts)));
  assert.equal(await solver.check(), "sat", "non-vacuous child-only positive");
  solver.reset();
  solver.add(And(eligibleChildCall, Not(emitted)));
  assert.equal(await solver.check(), "unsat", "eligible child call must pass both gates");
  solver.reset();
  solver.add(And(emitted, localHook));
  assert.equal(await solver.check(), "unsat", "a hooked target must not be replaced");
  solver.reset();
  solver.add(And(eligibleChildCall, Not(And(rootScripts, eligibleChildCall))));
  assert.equal(await solver.check(), "sat", "root-only gate mutant must be detected");
  solver.reset();
  const brokenEmission = And(
    toolingGate,
    scriptGate,
    visibleChildCall,
    Not(Or(localHook, rootHook, siblingHook)),
  );
  solver.add(And(emitted, Not(brokenEmission)));
  assert.equal(await solver.check(), "sat", "merged hook suppression mutant must be detected");
  console.log("Z3: positive SAT; gate/ownership violations UNSAT; both mutants SAT.");
} finally {
  await killThreads(api.em);
}

const sandbox = await mkdtemp(
  path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-node-run-model-"),
);
let cases = 0;
try {
  for (let mask = 0; mask < 32; mask++) {
    const declared = Boolean(mask & 1);
    const rootHook = Boolean(mask & 2);
    const childHook = Boolean(mask & 4);
    const siblingHook = Boolean(mask & 8);
    const rootHasScripts = Boolean(mask & 16);
    const root = path.join(sandbox, String(mask));
    const files = {
      "package.json": JSON.stringify({
        workspaces: declared ? ["packages/*"] : undefined,
        scripts: rootHasScripts
          ? { lint: "echo root", ...(rootHook ? { prelint: "echo root hook" } : {}) }
          : undefined,
      }),
      "packages/app/package.json": JSON.stringify({
        scripts: {
          lint: "echo local",
          check: "npm run lint",
          ...(childHook ? { prelint: "echo local hook" } : {}),
        },
      }),
      "packages/sibling/package.json": JSON.stringify({
        scripts: {
          lint: "echo sibling",
          ...(siblingHook ? { prelint: "echo sibling hook" } : {}),
        },
      }),
    };
    for (const [filename, content] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content);
    }
    const report = await analyzeRepository({
      cwd: root,
      targetPath: ".",
      mode: "strict",
      topCount: 1000,
    });
    const findings = report.findings.filter(
      (finding) => finding.ruleId === "prefer-node-run-over-npm-run",
    );
    assert.equal(findings.length, Number(declared && !childHook), `emission mask ${mask}`);
    if (declared && !childHook) {
      assert.equal(findings[0]!.location.path, "packages/app/package.json");
      assert.equal(
        findings[0]!.aiHandoff.includes("lifecycle hooks prelint"),
        false,
        `hook scope mask ${mask}`,
      );
    }
    cases++;
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
console.log(`TypeScript analyzer agrees on ${cases} generated cases; no scripts executed.`);
