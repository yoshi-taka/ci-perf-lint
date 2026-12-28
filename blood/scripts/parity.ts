#!/usr/bin/env bun
// Differential parity harness: compares normalized `--findings-only --format json`
// output between the TypeScript CLI and a Blood CLI binary, plus golden reporter
// outputs, CLI option behavior, and a pinned real-repository corpus.
//
// Usage (from repo root):
//   bun blood/scripts/parity.ts --blood /tmp/apl-blood
//   bun blood/scripts/parity.ts --blood /tmp/apl-blood --filter prefer-fast-cache
//   bun blood/scripts/parity.ts --blood /tmp/apl-blood --repo /path/to/repo
//   bun blood/scripts/parity.ts --blood /tmp/apl-blood --corpus blood/parity-corpus.json
//   bun blood/scripts/parity.ts --blood /tmp/apl-blood --cli --golden
//
// corpus JSON is an array of { name, path, commit? }; when commit is set the
// checkout HEAD must match it or the entry is reported as an error.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { BLOOD_ONLY_RULES } from "./blood_only_rules.ts";

const scriptDir = import.meta.dir;
const repoRoot = path.resolve(scriptDir, "..", "..");
const fixturesRoot = path.join(repoRoot, "test", "fixtures");
const goldenRoot = path.join(repoRoot, "test", "golden");

const GOLDEN_FORMATS = ["json", "text", "markdown", "handoff"] as const;

interface Args {
  blood?: string;
  filter?: string;
  limit?: number;
  concurrency: number;
  timeoutMs: number;
  repos: string[];
  corpus?: string;
  cli: boolean;
  golden: boolean;
}

function usage(): string {
  return `Usage: bun blood/scripts/parity.ts [options]

Options:
  --blood <path>       Blood CLI binary (default: $BLOOD_BIN, else build release to temp)
  --filter <text>      Only run fixture/repo targets whose name includes text
  --limit <n>          Stop after n fixture targets
  --repo <path>        Compare a repository target instead of fixtures (repeatable)
  --corpus <json>      Compare pinned repo entries from a JSON file
  --cli                Also compare CLI option behavior
  --golden             Also compare golden reporter outputs (default when running fixtures)
  --concurrency <n>    Parallel target workers (default: min(8, CPUs))
  --timeout-ms <n>     Per-CLI timeout in milliseconds (default: 60000)
  --help               Show this help`;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    concurrency: Math.min(8, Math.max(1, availableParallelism())),
    timeoutMs: 60_000,
    repos: [],
    cli: false,
    golden: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = () => {
      const value = argv[++i];
      if (value === undefined) {
        throw new Error(`missing value for ${arg}`);
      }
      return value;
    };
    switch (arg) {
      case "--blood":
        args.blood = next();
        break;
      case "--filter":
        args.filter = next();
        break;
      case "--limit": {
        const n = Number.parseInt(next(), 10);
        if (!Number.isFinite(n) || n <= 0) throw new Error("--limit must be a positive integer");
        args.limit = n;
        break;
      }
      case "--repo":
        args.repos.push(next());
        break;
      case "--corpus":
        args.corpus = next();
        break;
      case "--cli":
        args.cli = true;
        break;
      case "--golden":
        args.golden = true;
        break;
      case "--concurrency": {
        const n = Number.parseInt(next(), 10);
        if (!Number.isFinite(n) || n <= 0) throw new Error("--concurrency must be positive");
        args.concurrency = n;
        break;
      }
      case "--timeout-ms": {
        const n = Number.parseInt(next(), 10);
        if (!Number.isFinite(n) || n <= 0) throw new Error("--timeout-ms must be positive");
        args.timeoutMs = n;
        break;
      }
      case "--help":
      case "-h":
        console.log(usage());
        process.exit(0);
      default:
        throw new Error(`unknown option: ${arg}\n\n${usage()}`);
    }
  }
  return args;
}

function findBloodExecutable(args: Args): string {
  if (args.blood) {
    if (!existsSync(args.blood)) throw new Error(`Blood binary not found: ${args.blood}`);
    return path.resolve(args.blood);
  }
  const envBin = process.env.BLOOD_BIN;
  if (envBin && existsSync(envBin)) return path.resolve(envBin);
  const home = process.env.HOME ?? "";
  const candidates = [
    home ? path.join(home, ".blood", "bin", "blood") : undefined,
    "blood",
  ].filter((candidate): candidate is string => Boolean(candidate));
  const bloodCommand =
    candidates.find((candidate) =>
      candidate === "blood" ? spawnSync("blood", ["--version"]).status === 0 : existsSync(candidate),
    ) ?? "blood";
  const out = path.join(tmpdir(), `apl-parity-blood-${process.pid}`);
  const build = spawnSync(bloodCommand, ["build", "--release", "-o", out], {
    cwd: path.join(repoRoot, "blood"),
    stdio: "inherit",
  });
  if (build.status !== 0) throw new Error(`failed to build Blood CLI (exit ${build.status})`);
  return out;
}

interface Finding {
  [key: string]: unknown;
}

function excludeBloodOnlyRules(findings: Finding[]): Finding[] {
  return findings.filter((finding) => {
    const id = finding.ruleId;
    return typeof id !== "string" || !BLOOD_ONLY_RULES.has(id);
  });
}

function assertBloodOnlyRulesExclusive(): void {
  const source = readFileSync(path.join(repoRoot, "src", "rule-engine", "rule-id.ts"), "utf8");
  const typescriptRuleIds = new Set<string>();
  const re = /"([^"]+)": \{ kind: "(workflow|repository)" \}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    typescriptRuleIds.add(match[1]!);
  }
  const shared = [...BLOOD_ONLY_RULES].filter((id) => typescriptRuleIds.has(id));
  if (shared.length) {
    throw new Error(
      `BLOOD_ONLY_RULES must not include rules implemented by TypeScript: ${shared.join(", ")}`,
    );
  }
}

function filterBloodOnlyJsonOutput(output: string): string {
  try {
    const parsed = JSON.parse(output) as unknown;
    if (!Array.isArray(parsed)) return output;
    const filtered = excludeBloodOnlyRules(parsed as Finding[]);
    return filtered.length === parsed.length ? output : JSON.stringify(filtered);
  } catch {
    return output;
  }
}

function normalizeFindingJsonOutput(output: string): string {
  try {
    const parsed = JSON.parse(output) as unknown;
    const value = Array.isArray(parsed) ? excludeBloodOnlyRules(parsed as Finding[]) : parsed;
    return canonicalJson(value);
  } catch {
    return output.trim();
  }
}

const NORMALIZED_FIELDS = [
  "ruleId",
  "severity",
  "confidence",
  "score",
  "scope",
  "workflow",
  "location",
  "message",
  "why",
  "suggestion",
  "measurementHint",
  "aiHandoff",
  "docsPath",
] as const;

function normalizeFinding(finding: Finding): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of NORMALIZED_FIELDS) {
    const value = finding[field];
    if (value === undefined) {
      out[field] = null;
      continue;
    }
    if (field === "location" && value && typeof value === "object") {
      const loc = value as Record<string, unknown>;
      out[field] = { path: loc.path ?? null, line: loc.line ?? null, column: loc.column ?? null };
      continue;
    }
    out[field] = value;
  }
  return out;
}

function normalizeFindings(findings: Finding[]): string {
  return JSON.stringify(
    findings
      .map(normalizeFinding)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  );
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

function deepJsonEqual(left: string, right: string): boolean {
  try {
    return canonicalJson(JSON.parse(left)) === canonicalJson(JSON.parse(right));
  } catch {
    return false;
  }
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

async function runCli(argv: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  const proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeoutMs);
  try {
    const [code, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { code, stdout, stderr, timedOut };
  } finally {
    clearTimeout(timer);
  }
}

function parseFindings(result: RunResult, label: string): Finding[] | string {
  if (result.timedOut) return `${label}: timed out`;
  if (result.code !== 0 && result.code !== 1) {
    return `${label}: exit ${result.code}: ${result.stderr.trim().slice(0, 500)}`;
  }
  try {
    const parsed = JSON.parse(result.stdout) as unknown;
    if (!Array.isArray(parsed)) return `${label}: stdout is not a JSON array`;
    return parsed as Finding[];
  } catch (error) {
    return `${label}: invalid JSON (${error instanceof Error ? error.message : String(error)}); stderr: ${result.stderr.trim().slice(0, 500)}`;
  }
}

interface Target {
  kind: "fixture" | "repo" | "golden";
  name: string;
  path: string;
  format?: (typeof GOLDEN_FORMATS)[number];
}

interface TargetOutcome {
  target: Target;
  ok: boolean;
  error?: string;
  tsCount?: number;
  bloodCount?: number;
  detail?: string;
  durationMs: number;
}

async function compareTarget(
  target: Target,
  bloodBin: string,
  args: Args,
): Promise<TargetOutcome> {
  const started = performance.now();
  const rel = path.relative(repoRoot, target.path) || ".";
  // Keep outside-repo paths absolute; inside-repo paths relative so location output matches.
  const cliTarget = rel.startsWith("..") || path.isAbsolute(rel) ? target.path : rel;
  const cliArgs =
    target.kind === "golden"
      ? [
          cliTarget,
          "--format",
          target.format!,
          "--findings-only",
          "--mode",
          "exploratory",
          "--top",
          "100",
        ]
      : [cliTarget, "--format", "json", "--findings-only"];
  const tsCmd = ["bun", path.join(repoRoot, "src", "cli.ts"), ...cliArgs];
  const bloodCmd = [bloodBin, ...cliArgs];
  const [tsRun, bloodRun] = await Promise.all([
    runCli(tsCmd, repoRoot, args.timeoutMs),
    runCli(bloodCmd, repoRoot, args.timeoutMs),
  ]);
  const durationMs = Math.round(performance.now() - started);
  if (target.kind === "golden") {
    if (tsRun.timedOut || bloodRun.timedOut) {
      return { target, ok: false, error: "timed out", durationMs };
    }
    if (tsRun.code !== bloodRun.code) {
      return {
        target,
        ok: false,
        error: `exit mismatch ts=${tsRun.code} blood=${bloodRun.code}`,
        durationMs,
      };
    }
    if (tsRun.code !== 0 && tsRun.code !== 1) {
      return {
        target,
        ok: false,
        error: `unexpected exit ${tsRun.code}: ${tsRun.stderr.trim().slice(0, 500)}`,
        durationMs,
      };
    }
    let tsOut = tsRun.stdout.trimEnd();
    let bloodOut = bloodRun.stdout.trimEnd();
    if (target.format === "json") {
      tsOut = filterBloodOnlyJsonOutput(tsOut);
      bloodOut = filterBloodOnlyJsonOutput(bloodOut);
    }
    const equal =
      target.format === "json"
        ? deepJsonEqual(tsOut, bloodOut)
        : tsOut === bloodOut;
    if (equal) {
      return { target, ok: true, durationMs };
    }
    let detail: string;
    if (tsOut !== bloodOut) {
      const tsLines = tsOut.split(/\r?\n/);
      const bloodLines = bloodOut.split(/\r?\n/);
      const firstDiff = tsLines.findIndex((line, index) => line !== bloodLines[index]);
      detail = JSON.stringify(
        {
          firstDiffLine: firstDiff,
          typescript: tsLines.slice(Math.max(0, firstDiff - 1), firstDiff + 4),
          blood: bloodLines.slice(Math.max(0, firstDiff - 1), firstDiff + 4),
        },
        null,
        2,
      );
    } else {
      detail = JSON.stringify({ typescript: tsOut.slice(0, 1000), blood: bloodOut.slice(0, 1000) }, null, 2);
    }
    return { target, ok: false, detail, durationMs };
  }
  const tsFindings = parseFindings(tsRun, "typescript");
  if (typeof tsFindings === "string") {
    return { target, ok: false, error: tsFindings, durationMs };
  }
  const bloodFindings = parseFindings(bloodRun, "blood");
  if (typeof bloodFindings === "string") {
    return { target, ok: false, error: bloodFindings, durationMs };
  }
  const sharedTsFindings = excludeBloodOnlyRules(tsFindings);
  const sharedBloodFindings = excludeBloodOnlyRules(bloodFindings);
  const tsNorm = normalizeFindings(sharedTsFindings);
  const bloodNorm = normalizeFindings(sharedBloodFindings);
  if (tsNorm === bloodNorm) {
    return {
      target,
      ok: true,
      tsCount: sharedTsFindings.length,
      bloodCount: sharedBloodFindings.length,
      durationMs,
    };
  }
  const tsSorted = JSON.parse(tsNorm) as Record<string, unknown>[];
  const bloodSorted = JSON.parse(bloodNorm) as Record<string, unknown>[];
  const tsSet = new Set(tsSorted.map((f) => JSON.stringify(f)));
  const bloodSet = new Set(bloodSorted.map((f) => JSON.stringify(f)));
  const missing = tsSorted.filter((f) => !bloodSet.has(JSON.stringify(f)));
  const extra = bloodSorted.filter((f) => !tsSet.has(JSON.stringify(f)));
  return {
    target,
    ok: false,
    tsCount: sharedTsFindings.length,
    bloodCount: sharedBloodFindings.length,
    detail: JSON.stringify({ missingInBlood: missing.slice(0, 3), extraInBlood: extra.slice(0, 3) }, null, 2),
    durationMs,
  };
}

function kebabCase(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

interface CliCase {
  name: string;
  argv: string[];
  normalizeStdout?: (output: string) => string;
  normalizeStderr?: (output: string) => string;
}

async function compareCli(args: Args, bloodBin: string): Promise<TargetOutcome[]> {
  const sample = path.join(fixturesRoot, "sample-repo");
  const cases: CliCase[] = [
    { name: "cli --list-rules", argv: ["--list-rules"] },
    { name: "cli --version", argv: ["--version"] },
    { name: "cli --help", argv: ["--help"] },
    { name: "cli -h", argv: ["-h"] },
    { name: "cli --timings", argv: ["--timings"] },
    { name: "cli --json", argv: ["--json"] },
    { name: "cli unknown flag", argv: ["--foo"] },
    { name: "cli similar flag suggestion", argv: ["--formt"] },
    { name: "cli ambiguous prefix", argv: ["--show"] },
    { name: "cli missing path", argv: ["__apl_missing_path__"] },
    { name: "cli --top missing", argv: ["--top"] },
    { name: "cli --top zero", argv: ["--top", "0"] },
    { name: "cli --top non-integer", argv: ["--top", "abc"] },
    { name: "cli --top decimal", argv: ["--top", "2.5"] },
    { name: "cli --format missing", argv: ["--format"] },
    { name: "cli --format invalid", argv: ["--format", "bogus"] },
    { name: "cli --mode missing", argv: ["--mode"] },
    { name: "cli --mode invalid", argv: ["--mode", "bogus"] },
    { name: "cli --fail-on missing", argv: ["--fail-on"] },
    { name: "cli --fail-on invalid", argv: ["--fail-on", "bogus"] },
    { name: "cli --assume-visibility missing", argv: ["--assume-visibility"] },
    { name: "cli --assume-visibility invalid", argv: ["--assume-visibility", "internal"] },
    { name: "cli conflicting scope flags", argv: ["--workflow-only", "--repository-only"] },
    { name: "cli conflicting fix flags", argv: ["--fix", "--diff"] },
    { name: "cli extra positional", argv: [sample, sample] },
    {
      name: "cli option prefixes and resolved aliases",
      argv: [sample, "--repo", "--find", "--form", "json"],
      normalizeStdout: normalizeFindingJsonOutput,
    },
    {
      name: "cli --findings-only --format json --mode exploratory",
      argv: [
        sample,
        "--findings-only",
        "--format",
        "json",
        "--mode",
        "exploratory",
        "--top",
        "100",
      ],
      normalizeStdout: normalizeFindingJsonOutput,
    },
    {
      name: "cli --fail-on error exit code",
      argv: [sample, "--findings-only", "--format", "json", "--fail-on", "error"],
      normalizeStdout: normalizeFindingJsonOutput,
    },
    {
      name: "cli --fail-on suggestion exit code",
      argv: [sample, "--findings-only", "--format", "json", "--fail-on", "suggestion"],
      normalizeStdout: normalizeFindingJsonOutput,
    },
    {
      name: "cli --exit-zero takes precedence",
      argv: [sample, "--findings-only", "--format", "json", "--fail-on", "error", "--exit-zero"],
      normalizeStdout: normalizeFindingJsonOutput,
    },
    {
      name: "cli --show-workflows",
      argv: [sample, "--show-workflows"],
    },
    {
      name: "cli --diff no fixable findings",
      argv: [sample, "--diff"],
    },
    {
      name: "cli --diff docker cache import",
      argv: [
        path.join(fixturesRoot, "docker-cache-export-without-import-like"),
        "--diff",
      ],
    },
  ];
  const outcomes: TargetOutcome[] = [];
  for (const cliCase of cases) {
    const started = performance.now();
    const [tsRun, bloodRun] = await Promise.all([
      runCli(["bun", path.join(repoRoot, "src", "cli.ts"), ...cliCase.argv], repoRoot, args.timeoutMs),
      runCli([bloodBin, ...cliCase.argv], repoRoot, args.timeoutMs),
    ]);
    const durationMs = Math.round(performance.now() - started);
    const target: Target = { kind: "golden", name: cliCase.name, path: cliCase.name };
    if (tsRun.timedOut || bloodRun.timedOut) {
      outcomes.push({ target, ok: false, error: "timed out", durationMs });
      continue;
    }
    if (tsRun.code !== bloodRun.code) {
      outcomes.push({
        target,
        ok: false,
        error: `exit mismatch ts=${tsRun.code} blood=${bloodRun.code}`,
        detail: JSON.stringify(
          {
            typescriptStderr: tsRun.stderr.trim().slice(0, 1000),
            bloodStderr: bloodRun.stderr.trim().slice(0, 1000),
          },
          null,
          2,
        ),
        durationMs,
      });
      continue;
    }
    const normalizeStdout = cliCase.normalizeStdout ?? ((output: string) => output.trimEnd());
    const normalizeStderr = cliCase.normalizeStderr ?? ((output: string) => output.trimEnd());
    const tsOut = normalizeStdout(tsRun.stdout);
    const bloodOut = normalizeStdout(bloodRun.stdout);
    const tsErr = normalizeStderr(tsRun.stderr);
    const bloodErr = normalizeStderr(bloodRun.stderr);
    if (tsOut === bloodOut && tsErr === bloodErr) {
      outcomes.push({ target, ok: true, durationMs });
    } else {
      outcomes.push({
        target,
        ok: false,
        detail: JSON.stringify(
          {
            typescriptStdout: tsOut.slice(0, 1000),
            bloodStdout: bloodOut.slice(0, 1000),
            typescriptStderr: tsErr.slice(0, 1000),
            bloodStderr: bloodErr.slice(0, 1000),
          },
          null,
          2,
        ),
        durationMs,
      });
    }
  }
  return outcomes;
}

function verifyCommit(repoPath: string, commit: string): string | undefined {
  const result = spawnSync("git", ["-C", repoPath, "rev-parse", "HEAD"], { encoding: "utf8" });
  if (result.status !== 0) return `git rev-parse failed: ${result.stderr.trim()}`;
  const head = result.stdout.trim();
  return head === commit ? undefined : `HEAD ${head} does not match pinned ${commit}`;
}

function collectTargets(args: Args): { targets: Target[]; errors: string[] } {
  const targets: Target[] = [];
  const errors: string[] = [];
  const runGolden = args.golden || (args.repos.length === 0 && !args.corpus);
  if (args.repos.length === 0 && !args.corpus) {
    if (!existsSync(fixturesRoot)) {
      errors.push(`fixtures directory not found: ${fixturesRoot}`);
      return { targets, errors };
    }
    const names = readdirSync(fixturesRoot)
      .filter((name) => statSync(path.join(fixturesRoot, name)).isDirectory())
      .sort();
    for (const name of names) {
      if (args.filter && !name.includes(args.filter)) continue;
      const fixtureOffset = targets.length;
      targets.push({ kind: "fixture", name, path: path.join(fixturesRoot, name) });
      if (args.limit !== undefined && targets.length >= args.limit) {
        // limit applies to fixture targets; golden targets are added separately below.
      }
      void fixtureOffset;
    }
    if (args.limit !== undefined) {
      targets.splice(args.limit);
    }
  }
  for (const repoPath of args.repos) {
    const resolved = path.resolve(repoPath);
    const name = path.basename(resolved);
    if (!existsSync(resolved)) {
      errors.push(`repo not found: ${repoPath}`);
      continue;
    }
    if (args.filter && !name.includes(args.filter) && !resolved.includes(args.filter)) continue;
    targets.push({ kind: "repo", name, path: resolved });
  }
  if (args.corpus) {
    try {
      const entries = JSON.parse(readFileSync(args.corpus, "utf8")) as Array<{
        name?: string;
        path: string;
        commit?: string;
      }>;
      if (!Array.isArray(entries)) throw new Error("corpus JSON must be an array");
      for (const entry of entries) {
        const resolved = path.resolve(path.dirname(args.corpus), entry.path);
        const name = entry.name ?? path.basename(resolved);
        if (args.filter && !name.includes(args.filter) && !resolved.includes(args.filter)) continue;
        if (!existsSync(resolved)) {
          errors.push(`corpus repo not found: ${name} (${resolved})`);
          continue;
        }
        if (entry.commit) {
          const mismatch = verifyCommit(resolved, entry.commit);
          if (mismatch) {
            errors.push(`pinned corpus ${name}: ${mismatch}`);
            continue;
          }
        }
        targets.push({ kind: "repo", name, path: resolved });
      }
    } catch (error) {
      errors.push(`failed to read corpus ${args.corpus}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (runGolden && existsSync(goldenRoot)) {
    const goldenNames = readdirSync(goldenRoot)
      .filter((name) => name.includes("."))
      .map((name) => name.slice(0, name.lastIndexOf(".")))
      .filter((name, index, all) => all.indexOf(name) === index)
      .sort();
    for (const name of goldenNames) {
      if (args.filter && !name.toLowerCase().includes(args.filter.toLowerCase())) continue;
      const fixtureDir = kebabCase(name);
      const fixturePath = path.join(fixturesRoot, fixtureDir);
      if (!existsSync(fixturePath)) {
        errors.push(`golden fixture not found for ${name}: ${fixturePath}`);
        continue;
      }
      for (const format of GOLDEN_FORMATS) {
        const goldenFile = path.join(goldenRoot, `${name}.${format}`);
        if (!existsSync(goldenFile)) continue;
        targets.push({
          kind: "golden",
          name: `golden ${name}.${format}`,
          path: fixturePath,
          format,
        });
      }
    }
  }
  return { targets, errors };
}

async function main(): Promise<number> {
  const startedAt = performance.now();
  const args = parseArgs(process.argv.slice(2));
  assertBloodOnlyRulesExclusive();
  const bloodBin = findBloodExecutable(args);
  const { targets, errors } = collectTargets(args);
  const outcomes: TargetOutcome[] = [];
  let nextIndex = 0;
  const total = targets.length;

  const worker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= total) return;
      const target = targets[index]!;
      outcomes[index] = await compareTarget(target, bloodBin, args);
    }
  };
  await Promise.all(Array.from({ length: Math.min(args.concurrency, Math.max(1, total)) }, worker));
  if (args.cli) {
    outcomes.push(...(await compareCli(args, bloodBin)));
  }

  let matched = 0;
  let mismatched = 0;
  let errored = errors.length;
  for (const outcome of outcomes) {
    if (outcome.ok) {
      matched++;
      continue;
    }
    if (outcome.error) errored++;
    else mismatched++;
    const countInfo =
      outcome.tsCount !== undefined || outcome.bloodCount !== undefined
        ? ` (ts=${outcome.tsCount}, blood=${outcome.bloodCount})`
        : "";
    console.error(`\n[MISMATCH] ${outcome.target.kind} ${outcome.target.name}${countInfo}`);
    if (outcome.error) console.error(`  error: ${outcome.error}`);
    if (outcome.detail) console.error(outcome.detail);
  }
  for (const error of errors) {
    console.error(`[ERROR] ${error}`);
  }
  const elapsed = Math.round((performance.now() - startedAt) / 1000);
  console.log(
    `parity: ${matched} matched, ${mismatched} mismatched, ${errored} errors (${targets.length} targets, ${elapsed}s)`,
  );
  return mismatched + errored === 0 ? 0 : 1;
}

process.exit(await main());
