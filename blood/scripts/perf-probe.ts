#!/usr/bin/env bun
// Median wall-time probe for the Blood CLI against repository targets.
//
// Usage (from anywhere):
//   bun blood/scripts/perf-probe.ts --blood /tmp/apl-blood --repo /path/to/repo --runs 5
//   bun blood/scripts/perf-probe.ts --blood /tmp/apl-blood --ts --repo /path/to/repo
//
// `--ts` also times `bun src/cli.ts` from the repository root for comparison.
// Findings-only JSON is requested; exit status 0 or 1 (findings) is accepted.

import path from "node:path";
import { spawnSync } from "node:child_process";

interface Options {
  blood?: string;
  runs: number;
  repos: string[];
  ts: boolean;
}

function usage(): string {
  return "Usage: bun blood/scripts/perf-probe.ts [--blood PATH] [--runs N] [--ts] --repo PATH [--repo PATH...]";
}

function parseArgs(argv: string[]): Options {
  const options: Options = { runs: 5, repos: [], ts: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`missing value for ${arg}`);
      return value;
    };
    if (arg === "--blood") options.blood = next();
    else if (arg === "--runs") options.runs = Math.max(1, Number(next()) || 1);
    else if (arg === "--repo") options.repos.push(path.resolve(next()));
    else if (arg === "--ts") options.ts = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else {
      throw new Error(`unknown option: ${arg}\n${usage()}`);
    }
  }
  if (!options.blood && !options.ts) {
    throw new Error(`--blood or --ts is required\n${usage()}`);
  }
  if (options.repos.length === 0) {
    throw new Error(`at least one --repo is required\n${usage()}`);
  }
  return options;
}

function timeCommand(command: string, args: string[], cwd: string): { ms: number; findings: number | null } {
  const started = performance.now();
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120_000,
  });
  const ms = performance.now() - started;
  if (result.error) throw result.error;
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`${command} exited ${result.status}: ${result.stderr.trim()}`);
  }
  let findings: number | null = null;
  try {
    const parsed = JSON.parse(result.stdout) as unknown;
    findings = Array.isArray(parsed) ? parsed.length : null;
  } catch {
    findings = null;
  }
  return { ms, findings };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

const options = parseArgs(process.argv.slice(2));
const repoRoot = path.resolve(import.meta.dir, "..", "..");
const tsEntry = path.join(repoRoot, "src", "cli.ts");
const commands: { name: string; command: string; args: (repo: string) => string[] }[] = [];
if (options.blood) {
  const blood = path.resolve(options.blood);
  commands.push({
    name: "blood",
    command: blood,
    args: (repo) => [repo, "--format", "json", "--findings-only"],
  });
}
if (options.ts) {
  commands.push({
    name: "ts",
    command: "bun",
    args: (repo) => [tsEntry, repo, "--format", "json", "--findings-only"],
  });
}

for (const repo of options.repos) {
  const label = path.basename(repo);
  const cells: string[] = [];
  for (const entry of commands) {
    const args = entry.args(repo);
    // Warm up process/file caches once, then measure repeated runs.
    timeCommand(entry.command, args, repoRoot);
    const samples: number[] = [];
    let findings: number | null = null;
    for (let run = 0; run < options.runs; run++) {
      const result = timeCommand(entry.command, args, repoRoot);
      samples.push(result.ms);
      findings = result.findings;
    }
    const med = median(samples);
    cells.push(`${entry.name}=${med.toFixed(0)}ms(min=${Math.min(...samples).toFixed(0)},findings=${findings ?? "?"})`);
  }
  console.log(`${label}\t${cells.join("\t")}`);
}
