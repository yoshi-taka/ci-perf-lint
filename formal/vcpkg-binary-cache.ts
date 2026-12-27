/** Optional Bun + Z3/WASM check for vcpkg binary-cache evidence.
 * Model scope: ordered step facts after YAML/shell parsing (plain install,
 * sourced install, GITHUB_ENV write, vcpkg cache step). Parsing is covered by
 * ordinary tests; the analyzer comparison uses real YAML inputs.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { init, killThreads, type Bool as Z3Bool } from "z3-solver";
import { analyzeRepository } from "../src/repo.ts";

type Option = "none" | "plain" | "sourced" | "env" | "cache";
const options: Option[] = ["none", "plain", "sourced", "env", "cache"];

const api = await init();
let compared = 0;
try {
  const context = new api.Context("vcpkg_binary_cache");
  const { Bool, Solver } = context;
  const And = context.And.bind(context),
    Not = context.Not.bind(context),
    Or = context.Or.bind(context);
  const solver = new Solver();
  solver.set("timeout", 10_000);

  async function check(formula: Z3Bool<"vcpkg_binary_cache">, expected: "sat" | "unsat") {
    solver.reset();
    solver.add(formula);
    const actual = await solver.check();
    assert.equal(
      actual,
      expected,
      `Expected ${expected}; got ${actual}${actual === "unknown" ? ` (${solver.reasonUnknown()})` : ""}: ${formula.sexpr()}`,
    );
  }

  const bools = () => [Bool.const("v0"), Bool.const("v1"), Bool.const("v2")] as const;
  const plain = bools(),
    sourced = [Bool.const("s0"), Bool.const("s1"), Bool.const("s2")] as const,
    envWrite = [Bool.const("e0"), Bool.const("e1"), Bool.const("e2")] as const,
    cache = [Bool.const("c0"), Bool.const("c1"), Bool.const("c2")] as const;
  const anyOf = (values: readonly Z3Bool<"vcpkg_binary_cache">[]) =>
    values.length === 0 ? Bool.val(false) : Or(...values);
  const effectiveUncached = plain.map((plainValue, index) =>
    And(plainValue, Not(anyOf(envWrite.slice(0, index)))),
  );
  const finding = Or(
    ...effectiveUncached.map((uncached, index) => And(uncached, Not(anyOf(cache.slice(0, index))))),
  );
  const mutantIgnoringEnvWrite = Or(
    ...plain.map((plainValue, index) => And(plainValue, Not(anyOf(cache.slice(0, index))))),
  );

  const assignments = (values: Partial<Record<string, boolean>>) =>
    And(
      ...[
        ...plain.map((value, i) => value.eq(values[`plain${i}`] ?? false)),
        ...sourced.map((value, i) => value.eq(values[`sourced${i}`] ?? false)),
        ...envWrite.map((value, i) => value.eq(values[`env${i}`] ?? false)),
        ...cache.map((value, i) => value.eq(values[`cache${i}`] ?? false)),
      ],
    );

  // Positive witness: an unsourced install without cache or env write reports.
  await check(And(assignments({ plain0: true }), finding), "sat");
  await check(And(finding, Not(Or(...plain))), "unsat");
  await check(And(finding, Not(Or(...effectiveUncached))), "unsat");

  // A prior GITHUB_ENV write suppresses later installs.
  await check(And(assignments({ env0: true, plain1: true }), finding), "unsat");
  // A later write does not suppress an earlier install.
  await check(And(assignments({ env1: true, plain0: true }), Not(finding)), "unsat");
  // An earlier cache step suppresses; a later cache step does not.
  await check(And(assignments({ cache0: true, plain1: true }), finding), "unsat");
  await check(And(assignments({ cache1: true, plain0: true }), Not(finding)), "unsat");
  // An install with --binarysource needs no cache step or env write.
  await check(And(assignments({ sourced0: true }), finding), "unsat");

  // Broken model ignoring persisted env writes must disagree.
  await check(
    And(assignments({ env0: true, plain1: true }), finding.neq(mutantIgnoringEnvWrite)),
    "sat",
  );

  const sandbox = await mkdtemp(
    path.join(process.env.CI_PERF_FORMAL_TMPDIR ?? tmpdir(), "apl-vcpkg-formal-"),
  );
  try {
    const workflowPath = path.join(sandbox, ".github/workflows/ci.yml");
    await mkdir(path.dirname(workflowPath), { recursive: true });
    for (const first of options) {
      for (const second of options) {
        for (const third of options) {
          const sequence = [first, second, third];
          const steps = sequence
            .map((option) => {
              if (option === "plain") {
                return { run: "vcpkg install protobuf:x64-windows" };
              }
              if (option === "sourced") {
                return {
                  run: "vcpkg install protobuf:x64-windows --binarysource=clear;filesystem,C:/vcpkg-cache",
                };
              }
              if (option === "env") {
                return {
                  run: 'echo "VCPKG_BINARY_SOURCES=clear;filesystem,C:/vcpkg-cache,readwrite" >> "$GITHUB_ENV"',
                };
              }
              if (option === "cache") {
                return {
                  uses: "actions/cache@v4",
                  with: { path: "C:\\vcpkg\\archives", key: "vcpkg-test" },
                };
              }
              return undefined;
            })
            .filter((step): step is Record<string, unknown> => step !== undefined);
          await writeFile(
            workflowPath,
            stringify({
              name: "CI",
              on: "push",
              jobs: {
                check: {
                  "runs-on": "windows-latest",
                  steps: steps.length > 0 ? steps : [{ run: "true" }],
                },
              },
            }),
          );
          const report = await analyzeRepository({
            cwd: sandbox,
            targetPath: ".",
            mode: "strict",
            topCount: 100,
            workflowOnly: true,
          });
          assert.equal(
            report.analysisWarnings.some((warning) =>
              ["parser-error", "rule-error", "collector-error"].includes(warning.kind),
            ),
            false,
          );
          const actual = report.findings.some(
            (findingItem) => findingItem.ruleId === "vcpkg-install-without-binary-cache",
          );
          const values: Partial<Record<string, boolean>> = {};
          sequence.forEach((option, index) => {
            if (option === "plain") values[`plain${index}`] = true;
            if (option === "sourced") values[`sourced${index}`] = true;
            if (option === "env") values[`env${index}`] = true;
            if (option === "cache") values[`cache${index}`] = true;
          });
          solver.reset();
          solver.add(assignments(values));
          solver.add(finding.eq(actual));
          assert.equal(
            await solver.check(),
            "sat",
            `Z3 and analyzer disagree on ${sequence.join(",")} (actual=${actual})`,
          );
          compared += 1;
        }
      }
    }
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }

  console.log(
    `Z3 vcpkg cache properties + 1 broken-model control passed; analyzer matches all ${compared} step sequences.`,
  );
} finally {
  await killThreads(api.em);
}
