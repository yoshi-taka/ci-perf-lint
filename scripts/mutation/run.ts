import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { apply, generate, type Mutant } from "./mutants.ts";

type Choice = { name: string; observation: { stop: string; detail: string } };
type Report = {
  choices: Choice[];
  refused: number;
  skipped: number;
  picked: number;
  passed: number;
  failed: number;
  ok: boolean;
  refusals: { why: string }[];
};
type Outcome = {
  status: "passed" | "killed" | "timeout" | "invalid" | "error";
  detail?: string;
  tests?: string[];
  traps?: string[];
};

export function classify(report: Report, exit: number, expected?: string[]): Outcome {
  const choices = report.choices;
  const refusal = report.refusals?.[0]?.why ?? "";
  if (
    /timed out|timeout exceeded/i.test(refusal) ||
    choices.some((c) => /timeout|timedout/i.test(c.observation.stop))
  )
    return { status: "timeout", detail: refusal };
  if (report.refused || exit === 2)
    return { status: /^\[load\] rejected/.test(refusal) ? "invalid" : "error", detail: refusal };
  const tests = choices.map((c) => c.name).sort();
  if (
    !report.picked ||
    report.skipped ||
    report.picked !== tests.length ||
    (expected && JSON.stringify(tests) !== JSON.stringify(expected))
  )
    return { status: "error", detail: "Empty, skipped or changed test selection" };
  if (exit === 0 && report.ok && report.passed === report.picked && report.failed === 0)
    return { status: "passed", tests };
  const failed = choices.filter((c) => c.observation.stop === "Failed");
  if (
    exit === 1 &&
    failed.length &&
    failed.length === report.failed &&
    report.failed + report.passed === report.picked &&
    failed.every((c) => /^(blood failure: assert failed|blood trap: bounds_check)/.test(c.observation.detail))
  )
    return {
      status: "killed",
      tests: failed.map((c) => c.name),
      traps: failed.filter((c) => c.observation.detail.startsWith("blood trap:")).map((c) => c.name),
    };
  return {
    status: "error",
    detail:
      choices.find((c) => c.observation.stop !== "Complete")?.observation.detail || `Unexpected exit ${exit}`,
  };
}

const root = resolve(import.meta.dir, "../..");
function main() {
  const { values: v, positionals: files } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      run: { type: "boolean" },
      "all-tests": { type: "boolean" },
      test: { type: "string", multiple: true },
      offset: { type: "string", default: "0" },
      limit: { type: "string" },
      timeout: { type: "string" },
    },
  });
  if (!files.length || (v.test && v["all-tests"]))
    throw Error(
      "Usage: bun scripts/mutation/run.ts [--run] [--test src/..._tests.blood | --all-tests] [--offset N] [--limit N] src/...blood ...",
    );
  for (const file of [...files, ...(v.test ?? [])]) {
    if (!/^src\/(?:\w+\/)*\w+\.blood$/.test(file) || !existsSync(join(root, file)))
      throw Error(`Invalid source: ${file}`);
  }
  const offset = Number(v.offset),
    limit = Number(v.limit ?? Number.MAX_SAFE_INTEGER),
    timeout = Number(v.timeout ?? (v["all-tests"] ? 600 : 120)) * 1000;
  if (![offset, limit, timeout].every(Number.isSafeInteger) || offset < 0 || limit < 1 || timeout < 1)
    throw Error("Invalid range or timeout");
  const sources = new Map<string, string>();
  const sites: Mutant[] = [];
  for (const file of new Set(files)) {
    const text = readFileSync(join(root, file), "utf8");
    if (/_tests?\.blood$/.test(file) || /^\s*test\s+"/m.test(text))
      throw Error(`Refusing to mutate tests: ${file}`);
    sources.set(file, text);
    sites.push(...generate(file, text));
  }
  const selected = sites.slice(offset, offset + limit);
  if (!v.run) return console.log(JSON.stringify({ total: sites.length, offset, sites: selected }, null, 2));
  if (!selected.length) throw Error("No mutations selected");
  const blood =
    Bun.which(process.env.BLOOD_BIN || "blood") ??
    (process.env.BLOOD_BIN || join(homedir(), ".blood/bin/blood"));
  const parent = join(tmpdir(), "opencode");
  mkdirSync(parent, { recursive: true });
  const cwd = mkdtempSync(join(parent, "blood-mutation-"));
  function test(paths: string[], expected?: string[]): Outcome {
    const start = performance.now();
    const p = Bun.spawnSync([blood, "test", "--json", ...paths], {
      cwd,
      timeout,
      killSignal: "SIGKILL",
      maxBuffer: 32 * 1024 * 1024,
    });
    if (p.signalCode || p.exitCode === null)
      return {
        status: performance.now() - start >= timeout - 5 ? "timeout" : "error",
        detail: String(p.signalCode),
      };
    try {
      return classify(JSON.parse(p.stdout.toString()), p.exitCode, expected);
    } catch {
      return {
        status: "error",
        detail: (p.stderr.toString() || p.stdout.toString()).slice(-800) || "Missing Blood report",
      };
    }
  }
  const results: Array<
    Mutant & {
      status: string;
      index: number;
      paths: string[];
      testCount: number;
      failedTests?: string[];
      traps?: string[];
      detail?: string;
      ms: number;
    }
  > = [];
  const baselines = new Map<string, string[]>();
  try {
    for (const file of ["src", "main.blood", "package.blood", "package.lock", "video/ci_perf_lint.blood"])
      cpSync(join(root, file), join(cwd, file), { recursive: true, dereference: true });
    for (const [file, source] of sources) {
      if (readFileSync(join(cwd, file), "utf8") !== source) throw Error(`Source changed during copy: ${file}`);
    }
    for (const [index, site] of selected.entries()) {
      const path = join(cwd, site.file),
        original = sources.get(site.file)!;
      const paths = v["all-tests"] ? [] : (v.test ?? [site.file.replace(/\.blood$/, "_tests.blood")]);
      const key = JSON.stringify(paths);
      if (!baselines.has(key)) {
        for (const t of paths)
          if (!existsSync(join(cwd, t))) throw Error(`Missing ${t}; supply --test or --all-tests`);
        const baseline = test(paths);
        if (baseline.status !== "passed" || !baseline.tests)
          throw Error(`Baseline ${key}: ${JSON.stringify(baseline)}`);
        baselines.set(key, baseline.tests);
      }
      const expected = baselines.get(key)!;
      const start = performance.now();
      try {
        writeFileSync(path, apply(original, site));
        const result = test(paths, expected);
        const status = result.status === "passed" ? "survived" : result.status;
        const row = {
          ...site,
          index: offset + index,
          status,
          paths,
          testCount: expected.length,
          failedTests: status === "killed" ? result.tests : undefined,
          traps: result.traps?.length ? result.traps : undefined,
          detail: result.detail,
          ms: Math.round(performance.now() - start),
        };
        results.push(row);
        console.error(
          `${row.index} ${status} ${site.file}:${site.line}:${site.column} ${site.from} -> ${site.to}`,
        );
      } finally {
        writeFileSync(path, original);
      }
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  const count = (s: string) => results.filter((r) => r.status === s).length;
  const killed = count("killed"),
    survived = count("survived");
  console.log(
    JSON.stringify(
      {
        total: sites.length,
        offset,
        attempted: results.length,
        killed,
        survived,
        invalid: count("invalid"),
        timeout: count("timeout"),
        error: count("error"),
        score: killed + survived ? killed / (killed + survived) : null,
        results,
      },
      null,
      2,
    ),
  );
  process.exitCode = results.length !== killed + survived ? 2 : survived ? 1 : 0;
}
if (import.meta.main) main();
