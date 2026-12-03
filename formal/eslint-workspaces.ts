/** Optional finite dependency-driven gate/ownership model.
 * Known exact versions only: unknown, ESLint 8, old 9, concurrency-capable 9.
 * No npm/Bun/Yarn graph proof, range/config proof or runtime speed claim.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const ctx = new api.Context("eslint_workspace");
  const { Bool, Int, Solver, And, Or, Not } = ctx;
  const rootDeclared = Bool.const("root_declared");
  const childDeclared = Bool.const("child_declared");
  const siblingDeclared = Bool.const("sibling_declared");
  const rootVersion = Int.const("root_version");
  const childVersion = Int.const("child_version");
  const runs = Bool.const("runs");
  const explicit = Bool.const("explicit");
  const toolingGate = Or(rootDeclared, childDeclared, siblingDeclared);
  const lintGate = toolingGate;
  const advice = (version: typeof childVersion) =>
    Or(
      And(version.ge(900), version.lt(934)),
      And(version.ge(934), runs, Not(explicit)),
    );
  const expected = And(childDeclared, advice(childVersion));
  const emitted = And(toolingGate, lintGate, childDeclared, advice(childVersion));
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(And(childDeclared, Not(rootDeclared), childVersion.eq(940), runs, Not(explicit)));
  assert.equal(await solver.check(), "sat", "positive child-only control");
  solver.reset();
  solver.add(emitted.neq(expected));
  assert.equal(await solver.check(), "unsat", "dependency gates preserve eligible child evidence");
  solver.reset();
  solver.add(And(expected, Not(And(rootDeclared, childDeclared, advice(childVersion)))));
  assert.equal(await solver.check(), "sat", "root-only gate mutant detected");
  solver.reset();
  solver.add(And(childDeclared, rootDeclared, advice(rootVersion).neq(advice(childVersion))));
  assert.equal(await solver.check(), "sat", "borrowed root version mutant detected");
  console.log("Z3: positive SAT; child-gate disagreement UNSAT; root-gate/version mutants SAT.");
} finally {
  await killThreads(api.em);
}

const versions = [undefined, "8.57.1", "9.20.0", "9.34.0"];
const sandbox = await mkdtemp(
  path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-eslint-model-"),
);
let cases = 0;
try {
  for (const locked of [false, true]) {
    for (const rootVersion of versions) {
      for (const childVersion of versions) {
        for (const siblingVersion of versions) {
          const root = path.join(sandbox, String(cases));
          const files: Record<string, string> = {
            "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
          };
          const importers = ["lockfileVersion: '9.0'", "importers:"];
          const expected: string[] = [];
          for (const [directory, version] of [
            [".", rootVersion],
            ["packages/child", childVersion],
            ["packages/sibling", siblingVersion],
          ] as const) {
            const filename = directory === "." ? "package.json" : `${directory}/package.json`;
            files[filename] = JSON.stringify({
              devDependencies: version ? { eslint: locked ? "catalog:" : version } : undefined,
              scripts: { lint: "eslint ." },
            });
            if (locked && version) {
              importers.push(
                `  ${directory}:`,
                "    devDependencies:",
                "      eslint:",
                "        specifier: 'catalog:'",
                `        version: ${version}`,
              );
            }
            if (version?.startsWith("9.")) {
              expected.push(filename);
            }
          }
          if (locked) {
            files["pnpm-lock.yaml"] = importers.join("\n") + "\n";
          }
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
            (finding) => finding.ruleId === "prefer-eslint-concurrency",
          );
          assert.deepEqual(findings.map((finding) => finding.location.path).sort(), expected.sort());
          for (const finding of findings) {
            const version =
              finding.location.path === "package.json"
                ? rootVersion
                : finding.location.path.includes("/child/")
                  ? childVersion
                  : siblingVersion;
            assert.equal(finding.message.includes("below the release"), version === "9.20.0");
            assert.equal(finding.severity, "warning");
          }
          cases++;
        }
      }
    }
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
console.log(`Analyzer agrees on ${cases} manifest/importer cases; no package scripts executed.`);
