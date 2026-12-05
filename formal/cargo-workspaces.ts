/** Two-workspace/one-auto-member bound; no full Cargo/TOML/shell proof. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { init, killThreads } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";
import { cargoProjectIndex } from "../src/cargo-projects.ts";
import { RepositoryScanContext } from "../src/repository-scan-context.ts";

const api = await init();
try {
  const c = new api.Context("cargo_workspaces");
  const { Bool, And, Or, Not, Solver } = c;
  const declared = Bool.const("declared"), dependency = Bool.const("local_dependency");
  const excluded = Bool.const("excluded"), workspaceConfig = Bool.const("workspace_config");
  const packageConfig = Bool.const("package_a_config"), bConfig = Bool.const("package_b_config");
  const shear = Bool.const("shear_at_a"), recursive = Bool.const("machete_root");
  const partial = Bool.const("machete_at_a");
  const member = And(Or(declared, dependency), Not(excluded));
  const bAdvice = And(excluded, Not(bConfig), Not(recursive));
  const rootAdvice = And(Not(workspaceConfig), Not(shear), Not(recursive),
    Or(And(Not(packageConfig), Not(partial)), And(member, Not(bConfig))));
  const solver = new Solver();
  solver.set("timeout", 10000);
  solver.add(excluded, workspaceConfig, Not(bConfig), Not(recursive), bAdvice);
  assert.equal(await solver.check(), "sat", "independent excluded package positive exists");
  solver.reset(); solver.add(excluded, member);
  assert.equal(await solver.check(), "unsat", "excluded package cannot be a member");
  solver.reset(); solver.add(Not(declared), dependency, Not(excluded), Not(member));
  assert.equal(await solver.check(), "unsat", "in-tree path dependency is a member");
  solver.reset(); solver.add(bAdvice.neq(And(bAdvice, Not(workspaceConfig))));
  assert.equal(await solver.check(), "sat", "workspace-config leakage mutant detected");
  solver.reset(); solver.add(rootAdvice.neq(And(rootAdvice, Not(packageConfig))));
  assert.equal(await solver.check(), "sat", "package-config leakage mutant detected");
  solver.reset(); solver.add(member.neq(And(declared, Not(excluded))));
  assert.equal(await solver.check(), "sat", "ignored path-dependency mutant detected");
  console.log("Z3: positive SAT; two membership violations UNSAT; three mutants SAT.");
} finally { await killThreads(api.em); }

const sandbox = await mkdtemp(path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-cargo-workspaces-"));
const pkg = (name: string) => `[package]\nname="${name}"\nversion="0.1.0"\n[dependencies]\nserde="1"\n`;
try {
  for (let mask = 0; mask < 256; mask++) {
    const declared = Boolean(mask & 1), dependency = Boolean(mask & 2), excluded = Boolean(mask & 4);
    const workspaceConfig = Boolean(mask & 8), aConfig = Boolean(mask & 16), bConfig = Boolean(mask & 32);
    const checker = (mask >> 6) & 3;
    const steps = [
      { uses: "actions/checkout@v4" },
      { run: "cargo build --workspace" },
      { run: "cargo build", "working-directory": "packages/b" },
      ...(checker ? [{ run: checker === 1 ? "cargo shear --deny-warnings" : "cargo machete",
        "working-directory": checker === 3 ? "." : "packages/a" }] : []),
    ];
    const config = "\n[package.metadata.cargo-shear]\nignored=[]\n";
    const root = path.join(sandbox, String(mask));
    const files = {
      "Cargo.toml": `[workspace]\nmembers=${JSON.stringify(declared ? ["packages/*"] : ["packages/a"])}\n${excluded ? 'exclude=["packages/b"]\n' : ""}${workspaceConfig ? '[workspace.metadata.cargo-shear]\nignored=[]\n' : ""}`,
      "packages/a/Cargo.toml": pkg("a") + (dependency ? 'b={path="../b"}\n' : "") + (aConfig ? config : ""),
      "packages/a/src/lib.rs": "",
      "packages/b/Cargo.toml": pkg("b") + (bConfig ? config : ""),
      "packages/b/src/lib.rs": "",
      ".github/workflows/ci.yml": stringify({ on: "push", jobs: { check: { "runs-on": "ubuntu-latest", steps } } }),
    };
    for (const [filename, content] of Object.entries(files)) {
      const absolute = path.join(root, filename);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content);
    }
    const member = (declared || dependency) && !excluded;
    const owner = await cargoProjectIndex(new RepositoryScanContext(root, [])).resolve("packages/b");
    assert.equal(owner?.directory, member ? "." : excluded ? "packages/b" : undefined, `owner mask=${mask}`);
    const report = await analyzeRepository({ cwd: root, targetPath: ".", mode: "strict", topCount: 1000 });
    const actual = report.findings.filter((f) => f.ruleId === "prefer-cargo-shear-in-ci").map(f => f.location.path).sort();
    const rootChecked = checker === 1 || checker === 3;
    const aChecked = rootChecked || checker === 2;
    const rootAdvice = !workspaceConfig && ((!aConfig && !aChecked) || (member && !bConfig && !rootChecked));
    const bAdvice = excluded && !bConfig && checker !== 3;
    const expected = [...(rootAdvice ? ["Cargo.toml"] : []), ...(bAdvice ? ["packages/b/Cargo.toml"] : [])].sort();
    assert.deepEqual(actual, expected, `advice mask=${mask}`);
  }
  console.log("Analyzer/resolver: 256 membership/exclude/path/config/checker cases matched.");
} finally { await rm(sandbox, { recursive: true, force: true }); }
