/** Optional Bun + Z3/WASM check for nextest Makefile-tracing decisions.
 * Model scope: per-workflow visible facts after parsing (plain cargo test,
 * direct nextest adoption, resolved Makefile nextest adoption, opaque Makefile
 * work). The analyzer comparison uses real YAML/Makefile inputs.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

interface Shape {
  name: string;
  directTest: boolean;
  directAdoption: boolean;
  makeAdoption: boolean;
  opaqueMake: boolean;
  jobs: Record<string, unknown>;
  makefile?: string;
}

const workspaceFiles = {
  "Cargo.toml": '[workspace]\nmembers=["a","b"]\n',
  "a/Cargo.toml": '[package]\nname="a"\nversion="0.1.0"\n',
  "a/src/lib.rs": "pub fn value() -> u8 { 1 }\n",
  "b/Cargo.toml": '[package]\nname="b"\nversion="0.1.0"\n',
  "b/src/lib.rs": "pub fn value() -> u8 { 2 }\n",
};

const shapes: Shape[] = [
  {
    name: "none",
    directTest: false,
    directAdoption: false,
    makeAdoption: false,
    opaqueMake: false,
    jobs: { check: { "runs-on": "ubuntu-latest", steps: [{ run: "true" }] } },
  },
  {
    name: "literal-cargo-test",
    directTest: true,
    directAdoption: false,
    makeAdoption: false,
    opaqueMake: false,
    jobs: {
      check: { "runs-on": "ubuntu-latest", steps: [{ run: "cargo test --workspace" }] },
    },
  },
  {
    name: "direct-nextest",
    directTest: false,
    directAdoption: true,
    makeAdoption: false,
    opaqueMake: false,
    jobs: {
      check: { "runs-on": "ubuntu-latest", steps: [{ run: "cargo nextest run --workspace" }] },
    },
  },
  {
    name: "cargo-miri-nextest",
    directTest: false,
    directAdoption: true,
    makeAdoption: false,
    opaqueMake: false,
    jobs: {
      check: {
        "runs-on": "ubuntu-latest",
        steps: [{ run: "cargo miri nextest run --workspace" }],
      },
    },
  },
  {
    name: "install-action-tool-nextest",
    directTest: false,
    directAdoption: true,
    makeAdoption: false,
    opaqueMake: false,
    jobs: {
      check: {
        "runs-on": "ubuntu-latest",
        steps: [{ uses: "taiki-e/install-action@v2", with: { tool: "nextest@0.9" } }],
      },
    },
  },
  {
    name: "make-nextest",
    directTest: false,
    directAdoption: false,
    makeAdoption: true,
    opaqueMake: false,
    jobs: {
      check: { "runs-on": "ubuntu-latest", steps: [{ run: "make zjit-test" }] },
    },
    makefile: "zjit-test:\n\tcargo nextest run --workspace\n",
  },
  {
    name: "opaque-make",
    directTest: false,
    directAdoption: false,
    makeAdoption: false,
    opaqueMake: true,
    jobs: {
      check: { "runs-on": "ubuntu-latest", steps: [{ run: "make test" }] },
    },
    makefile: "test:\n\t./scripts/test.sh\n",
  },
  {
    name: "recipe-cargo-test",
    directTest: true,
    directAdoption: false,
    makeAdoption: false,
    opaqueMake: false,
    jobs: {
      check: { "runs-on": "ubuntu-latest", steps: [{ run: "make test" }] },
    },
    makefile: "CARGO ?= cargo\ntest:\n\t$(CARGO) test --workspace\n",
  },
  {
    name: "recipe-printed-nextest",
    directTest: false,
    directAdoption: false,
    makeAdoption: false,
    opaqueMake: true,
    jobs: {
      check: { "runs-on": "ubuntu-latest", steps: [{ run: "make test" }] },
    },
    makefile: "test:\n\techo 'cargo nextest run --workspace'\n",
  },
  {
    name: "missing-makefile",
    directTest: false,
    directAdoption: false,
    makeAdoption: false,
    opaqueMake: true,
    jobs: {
      check: { "runs-on": "ubuntu-latest", steps: [{ run: "make zjit-test" }] },
    },
  },
  {
    name: "recipe-directory-change",
    directTest: false,
    directAdoption: false,
    makeAdoption: false,
    opaqueMake: true,
    jobs: {
      check: { "runs-on": "ubuntu-latest", steps: [{ run: "make test" }] },
    },
    makefile: "test:\n\tcd sub && cargo test --workspace\n",
  },
  {
    name: "printed-cargo-test",
    directTest: false,
    directAdoption: false,
    makeAdoption: false,
    opaqueMake: false,
    jobs: {
      check: {
        "runs-on": "ubuntu-latest",
        steps: [{ run: "echo 'cargo test --workspace'" }],
      },
    },
  },
  {
    name: "literal-plus-make-nextest",
    directTest: true,
    directAdoption: false,
    makeAdoption: true,
    opaqueMake: false,
    jobs: {
      literal: { "runs-on": "ubuntu-latest", steps: [{ run: "cargo test --workspace" }] },
      make: { "runs-on": "ubuntu-latest", steps: [{ run: "make zjit-test" }] },
    },
    makefile: "zjit-test:\n\tcargo nextest run --workspace\n",
  },
];

const api = await init();
let compared = 0;
try {
  const context = new api.Context("nextest_makefile");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"nextest_makefile">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(actual, expected, `Expected ${expected}; got ${actual}: ${formula.sexpr()}`);
  }

  const directTest = Bool.const("directTest");
  const directAdoption = Bool.const("directAdoption");
  const makeAdoption = Bool.const("makeAdoption");
  const opaqueMake = Bool.const("opaqueMake");
  const heavy = Bool.const("heavy");
  const workflowFinding = And(directTest, heavy, Not(directAdoption));
  const repositoryFinding = And(heavy, Not(directAdoption), Not(makeAdoption));

  const assignments = (shape: Shape) =>
    And(
      directTest.eq(shape.directTest),
      directAdoption.eq(shape.directAdoption),
      makeAdoption.eq(shape.makeAdoption),
      opaqueMake.eq(shape.opaqueMake),
      heavy.eq(true),
    );

  // Positive witness: a visible plain test warns while repository advice remains.
  await check(And(assignments(shapes[1]!), workflowFinding, repositoryFinding), "sat");
  await check(And(workflowFinding, Not(directTest)), "unsat");
  await check(And(workflowFinding, directAdoption), "unsat");
  await check(And(repositoryFinding, directAdoption), "unsat");
  await check(And(repositoryFinding, makeAdoption), "unsat");
  // Opaque Makefile work does not hide repository advice.
  await check(And(assignments(shapes[6]!), repositoryFinding), "sat");
  // Makefile adoption does not suppress a visible plain test in another job.
  await check(And(assignments(shapes[12]!), workflowFinding, Not(repositoryFinding)), "sat");

  // Broken model: ignoring Makefile adoption in repository advice must disagree.
  const mutantIgnoringMake = And(heavy, Not(directAdoption));
  await check(And(assignments(shapes[5]!), repositoryFinding.neq(mutantIgnoringMake)), "sat");
  // Broken model: letting Makefile adoption hide a literal workflow test must disagree.
  const mutantHidingLiteral = And(directTest, heavy, Not(directAdoption), Not(makeAdoption));
  await check(And(assignments(shapes[12]!), workflowFinding.neq(mutantHidingLiteral)), "sat");

  const sandbox = await mkdtemp(
    path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-nextest-makefile-"),
  );
  try {
    for (const shape of shapes) {
      const root = path.join(sandbox, shape.name);
      await mkdir(path.join(root, ".github/workflows"), { recursive: true });
      for (const [relative, content] of Object.entries(workspaceFiles)) {
        const absolute = path.join(root, relative);
        await mkdir(path.dirname(absolute), { recursive: true });
        await writeFile(absolute, content);
      }
      await writeFile(
        path.join(root, ".github/workflows/ci.yml"),
        stringify({ name: "CI", on: "pull_request", jobs: shape.jobs }),
      );
      if (shape.makefile !== undefined) {
        await writeFile(path.join(root, "Makefile"), shape.makefile);
      }
      const report = await analyzeRepository({
        cwd: root,
        targetPath: ".",
        mode: "strict",
        topCount: 1000,
      });
      assert.equal(
        report.analysisWarnings.some((warning) =>
          ["parser-error", "rule-error", "collector-error"].includes(warning.kind),
        ),
        false,
        `${shape.name}: unexpected analysis warning`,
      );
      const workflowActual = report.findings.some(
        (finding) =>
          finding.ruleId === "prefer-nextest-for-heavy-rust-tests" &&
          finding.scope !== "repository",
      );
      const repositoryActual = report.findings.some(
        (finding) =>
          finding.ruleId === "prefer-nextest-for-heavy-rust-tests" &&
          finding.scope === "repository",
      );
      solver.reset();
      solver.add(assignments(shape));
      solver.add(workflowFinding.eq(workflowActual));
      solver.add(repositoryFinding.eq(repositoryActual));
      assert.equal(
        await solver.check(),
        "sat",
        `Z3 and analyzer disagree on ${shape.name} (workflow=${workflowActual}, repository=${repositoryActual})`,
      );
      compared += 1;
    }
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }

  console.log(
    `Z3 nextest Makefile properties + 2 broken-model controls passed; analyzer matches ${compared} workflow shapes.`,
  );
} finally {
  await killThreads(api.em);
}
