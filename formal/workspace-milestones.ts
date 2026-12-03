/** Optional exact-version model: local ownership, exemptions, gates and targets.
 * Does not prove range parsing, package-manager graphs or runtime savings.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

const api = await init();
try {
  const c = new api.Context("workspace_milestones");
  const { Int, Bool, And, Or, Not, If, Solver } = c;
  const version = Int.const("local_ts");
  const declared = Bool.const("local_declared");
  const published = Bool.const("local_published");
  const rootPublished = Bool.const("root_published");
  const rootDeclared = Bool.const("root_declared");
  const siblingDeclared = Bool.const("sibling_declared");
  const gate = Or(declared, rootDeclared, siblingDeclared);
  const eligible = And(declared, version.ge(500), version.lt(509), Not(published));
  const emitted = And(gate, eligible);
  const target = If(version.lt(502), 502, If(version.lt(505), 505, 509));
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(And(eligible, Not(rootDeclared), version.eq(508)));
  assert.equal(await solver.check(), "sat", "child-only positive");
  solver.reset();
  solver.add(eligible.neq(emitted));
  assert.equal(await solver.check(), "unsat", "gate preserves child eligibility");
  solver.reset();
  solver.add(And(emitted, target.le(version)));
  assert.equal(await solver.check(), "unsat", "target exceeds known local version");
  solver.reset();
  const borrowedExemption = And(
    gate, declared, version.ge(500), version.lt(509), Not(rootPublished),
  );
  solver.add(emitted.neq(borrowedExemption));
  assert.equal(await solver.check(), "sat", "root-publishing exemption mutant detected");
  solver.reset();
  solver.add(And(eligible, Not(And(rootDeclared, eligible))));
  assert.equal(await solver.check(), "sat", "root-only gate mutant detected");
  solver.reset();
  const vitest = Int.const("local_vitest_major");
  const next = If(vitest.lt(3), 3, vitest.add(1));
  solver.add(And(vitest.ge(0), vitest.lt(5), next.le(vitest)));
  assert.equal(await solver.check(), "unsat", "Vitest stage is strictly newer");
  solver.reset();
  solver.add(And(vitest.eq(4), next.eq(5)));
  assert.equal(await solver.check(), "sat", "Vitest positive control");
  console.log(
    "Z3: TS/Vitest positives SAT; gate/target violations UNSAT; exemption/root-gate mutants SAT.",
  );
} finally {
  await killThreads(api.em);
}

const tsVersions = [undefined, "5.8.3", "5.9.3"];
const vitestVersions = [undefined, "4.1.0", "5.0.0"];
const tsId = "prefer-typescript-5-performance-milestone";
const vitestId = "prefer-vitest-performance-milestone";
const sandbox = await mkdtemp(
  path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-workspace-milestones-"),
);
let count = 0;
try {
  for (const rootTs of tsVersions) {
    for (const childTs of tsVersions) {
      for (const rootVitest of vitestVersions) {
        for (const childVitest of vitestVersions) {
          for (let mask = 0; mask < 4; mask++) {
            const root = path.join(sandbox, String(count));
            const expected: string[] = [];
            for (const [filename, ts, vitest, publishing] of [
              ["package.json", rootTs, rootVitest, Boolean(mask & 1)],
              ["packages/child/package.json", childTs, childVitest, Boolean(mask & 2)],
              ["packages/sibling/package.json", "5.9.3", "5.0.0", true],
            ] as const) {
              const absolute = path.join(root, filename);
              await mkdir(path.dirname(absolute), { recursive: true });
              await writeFile(absolute, JSON.stringify({
                ...(filename === "package.json" ? { workspaces: ["packages/*"] } : {}),
                ...(publishing ? { types: "./index.d.ts" } : {}),
                devDependencies: {
                  ...(ts ? { typescript: ts } : {}),
                  ...(vitest ? { vitest } : {}),
                },
              }));
              if (ts === "5.8.3" && !publishing) expected.push(`${tsId}:${filename}`);
              if (vitest === "4.1.0") expected.push(`${vitestId}:${filename}`);
            }
            const report = await analyzeRepository({
              cwd: root, targetPath: ".", mode: "strict", topCount: 1000,
            });
            const findings = report.findings.filter(
              (finding) => [tsId, vitestId].includes(finding.ruleId),
            );
            assert.deepEqual(
              findings.map((finding) => `${finding.ruleId}:${finding.location.path}`).sort(),
              expected.sort(),
              `case ${count}`,
            );
            for (const finding of findings) {
              assert.equal(finding.severity, "warning");
              assert.match(
                finding.message,
                finding.ruleId === tsId ? /5\.9 speed milestone/ : /Vitest 5 speed milestone/,
              );
            }
            count++;
          }
        }
      }
    }
  }
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
console.log(`Analyzer agrees on ${count} scoped-version/exemption cases; no package scripts executed.`);
