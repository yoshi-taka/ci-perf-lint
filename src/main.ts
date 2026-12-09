import path from "node:path";
import { resolveOptionFlag } from "./cli-option-resolver.ts";
import { applySuggestedEdits } from "./fix-engine.ts";
import { collectWorkflowFiles, resolveWorkflowTarget } from "./fs.ts";
import { analyzeRepository } from "./repo.ts";
import { renderReport } from "./reporters.ts";
import type { AuditMode, OutputFormat, Severity } from "./types.ts";
import pkg from "../package.json" with { type: "json" };

interface LoggerLike {
  log: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

type FailOnSeverity = "error" | "warning" | "suggestion" | "none";

interface CliOptions {
  targetPath: string;
  format: OutputFormat;
  failOn: FailOnSeverity;
  exitZero: boolean;
  top: number;
  topSpecified: boolean;
  mode: AuditMode;
  workflowOnly: boolean;
  repositoryOnly: boolean;
  repositoryVisibility?: "private" | "public";
  findingsOnly: boolean;
  fix: boolean;
  diff: boolean;
  showWorkflows: boolean;
  showAllLocations: boolean;
  version: boolean;
  resolvedOptionAliases: {
    input: string;
    resolved: string;
  }[];
}

function timingsEnabled(): boolean {
  return process.env.CI_PERF_LINT_TIMINGS === "1";
}

function emitTiming(label: string, startedAt: number): void {
  if (!timingsEnabled()) {
    return;
  }

  process.stderr.write(`[timing] ${label}=${(performance.now() - startedAt).toFixed(1)}ms\n`);
}

const supportedOutputFormats = [
  "handoff",
  "text",
  "json",
  "markdown",
  "sarif",
  "github",
  "gitlab",
] as const satisfies readonly OutputFormat[];

const supportedOptionFlags = [
  "--help",
  "--version",
  "--format",
  "--fail-on",
  "--exit-zero",
  "--top",
  "--mode",
  "--findings-only",
  "--fix",
  "--diff",
  "--workflow-only",
  "--repository-only",
  "--assume-visibility",
  "--show-workflows",
  "--show-all-locations",
] as const;

function isOutputFormat(value: string): value is OutputFormat {
  return supportedOutputFormats.includes(value as OutputFormat);
}

function isAuditMode(value: string): value is AuditMode {
  return value === "strict" || value === "exploratory";
}

function isFailOnSeverity(value: string): value is FailOnSeverity {
  return value === "error" || value === "warning" || value === "suggestion" || value === "none";
}

const severityRank: Record<Severity, number> = { suggestion: 1, warning: 2, error: 3 };

function failsOnFindings(findings: readonly Severity[], failOn: FailOnSeverity): boolean {
  if (failOn === "none") {
    return false;
  }
  const threshold = severityRank[failOn];
  return findings.some((severity) => severityRank[severity] >= threshold);
}

function printHelp(logger: LoggerLike) {
  logger.log(`ci-perf-lint

Usage:
  bunx ci-perf-lint [path] [--format handoff|text|json|markdown|sarif|github|gitlab] [--mode strict|exploratory] [--top N] [--fail-on error|warning|suggestion|none] [--exit-zero] [--fix|--diff] [--workflow-only|--repository-only] [--findings-only] [--show-workflows] [--show-all-locations]

Options:
  --format              Output format: handoff (default), text, json, markdown, sarif,
                        github or gitlab. sarif emits one result per finding for GitHub
                        code scanning; github prints Actions annotations and gitlab
                        prints a GitLab Code Quality JSON report.
  --top N               Limit output to the top N findings. N counts rule groups
                        (aggregated findings); with --findings-only it counts flat findings.
  --mode                strict (default) or exploratory (includes suggestions).
  --fail-on             Minimum severity that exits non-zero: suggestion (default),
                        warning, error or none.
  --exit-zero           Always exit 0 for findings (same as --fail-on none; takes precedence).
  --fix                 Apply machine-safe suggested edits to the repository.
  --diff                Print the suggested edits as a diff without writing files.
  --workflow-only       Only workflow-scoped findings.
  --repository-only     Only repository-wide source/tooling findings.
  --assume-visibility private|public
                        Assert target repository visibility (default: unknown).
                        Inner-loop advice still requires private API verification.
  --findings-only       Emit a flat finding list with no aggregation or handoff guidance.
                        --format json becomes a raw finding array. --top N limits the list
                        only when explicitly passed; otherwise the full list is emitted.
  --show-workflows      List selected workflow files without auditing.
  --show-all-locations  Show all affected locations instead of a truncated list.

Examples:
  bunx ci-perf-lint .
  bunx ci-perf-lint . --format handoff
  bunx ci-perf-lint . --mode exploratory
  bunx ci-perf-lint . --workflow-only
  bunx ci-perf-lint . --repository-only
  bunx ci-perf-lint . --findings-only
  bunx ci-perf-lint . --findings-only --format json --top 20
  bunx ci-perf-lint . --fail-on warning
  bunx ci-perf-lint . --exit-zero
  bunx ci-perf-lint . --diff
  bunx ci-perf-lint . --show-workflows
  bunx ci-perf-lint . --show-all-locations
  bunx ci-perf-lint /path/to/repo --format markdown
  bunx ci-perf-lint . --format sarif > ci-perf-lint.sarif
  bunx ci-perf-lint . --format github
  bunx ci-perf-lint . --format json --top 5`);
}

export function parseArgs(args: string[]): CliOptions | null {
  const options: CliOptions = {
    targetPath: ".",
    format: "handoff",
    failOn: "suggestion",
    exitZero: false,
    top: 5,
    topSpecified: false,
    mode: "strict",
    workflowOnly: false,
    repositoryOnly: false,
    findingsOnly: false,
    fix: false,
    diff: false,
    showWorkflows: false,
    showAllLocations: false,
    version: false,
    resolvedOptionAliases: [],
  };

  let targetPathSpecified = false;

  for (let index = 0; index < args.length; index += 1) {
    const rawArg = args[index];

    if (rawArg === undefined) {
      continue;
    }

    const resolvedOption = rawArg.startsWith("--")
      ? resolveOptionFlag(rawArg, supportedOptionFlags)
      : { flag: rawArg };
    const arg = resolvedOption.flag;
    if (resolvedOption.resolvedFrom) {
      options.resolvedOptionAliases.push({
        input: resolvedOption.resolvedFrom,
        resolved: resolvedOption.flag,
      });
    }

    if (arg === "--help" || arg === "-h") {
      return null;
    }
    if (arg === "--version") {
      options.version = true;
      continue;
    }

    if (arg === "--format") {
      const value = args[index + 1];
      if (typeof value !== "string" || !isOutputFormat(value)) {
        throw new Error(`Unsupported format: ${String(value)}`);
      }
      options.format = value;
      index += 1;
      continue;
    }

    if (arg === "--fail-on") {
      const value = args[index + 1];
      if (typeof value !== "string" || !isFailOnSeverity(value)) {
        throw new Error(`Unsupported fail-on severity: ${String(value)}`);
      }
      options.failOn = value;
      index += 1;
      continue;
    }

    if (arg === "--exit-zero") {
      options.exitZero = true;
      continue;
    }

    if (arg === "--top") {
      const value = Number(args[index + 1]);
      if (!Number.isInteger(value) || value <= 0) {
        throw new Error(`Invalid --top value: ${String(args[index + 1])}`);
      }
      options.top = value;
      options.topSpecified = true;
      index += 1;
      continue;
    }

    if (arg === "--mode") {
      const value = args[index + 1];
      if (typeof value !== "string" || !isAuditMode(value)) {
        throw new Error(`Unsupported mode: ${String(value)}`);
      }
      options.mode = value;
      index += 1;
      continue;
    }

    if (arg === "--fix") {
      options.fix = true;
      continue;
    }

    if (arg === "--diff") {
      options.diff = true;
      continue;
    }

    if (arg === "--findings-only") {
      options.findingsOnly = true;
      continue;
    }

    if (arg === "--assume-visibility") {
      const value = args[index + 1];
      if (value !== "private" && value !== "public") {
        throw new Error(`Unsupported repository visibility: ${String(value)}`);
      }
      options.repositoryVisibility = value;
      index += 1;
      continue;
    }

    if (arg === "--workflow-only") {
      options.workflowOnly = true;
      continue;
    }

    if (arg === "--repository-only") {
      options.repositoryOnly = true;
      continue;
    }

    if (arg === "--show-workflows") {
      options.showWorkflows = true;
      continue;
    }

    if (arg === "--show-all-locations") {
      options.showAllLocations = true;
      continue;
    }

    if (arg.startsWith("--")) {
      throw new Error(`Unknown flag: ${arg}`);
    }

    if (targetPathSpecified) {
      throw new Error(`Unexpected extra positional argument: ${arg}`);
    }

    targetPathSpecified = true;
    options.targetPath = arg;
  }

  if (options.workflowOnly && options.repositoryOnly) {
    throw new Error("--workflow-only and --repository-only cannot be used together");
  }
  if (options.fix && options.diff) {
    throw new Error("--fix and --diff cannot be used together");
  }
  if (options.exitZero) {
    options.failOn = "none";
  }

  return options;
}

function renderWorkflowSelection(repoRoot: string, workflowFiles: string[]): string {
  const lines = ["Workflows selected:"];

  if (workflowFiles.length === 0) {
    lines.push("- No workflow files found.");
  } else {
    workflowFiles.forEach((workflowPath) => {
      lines.push(`- ${path.relative(repoRoot, workflowPath)}`);
    });
  }

  lines.push("");
  lines.push(`Total: ${workflowFiles.length} workflow${workflowFiles.length === 1 ? "" : "s"}`);
  return lines.join("\n");
}

export async function runCli(args: string[], cwd: string, logger: LoggerLike): Promise<number> {
  const cliStartedAt = performance.now();

  let options: CliOptions | null;

  try {
    options = parseArgs(args);
  } catch (error) {
    logger.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (options === null) {
    printHelp(logger);
    return 0;
  }
  if (options.version) {
    logger.log(pkg.version);
    return 0;
  }

  try {
    for (const resolvedOption of options.resolvedOptionAliases) {
      logger.error(`Resolved option ${resolvedOption.input} as ${resolvedOption.resolved}`);
    }

    if (options.showWorkflows) {
      const showWorkflowsStartedAt = performance.now();
      const inputPath = path.resolve(cwd, options.targetPath);
      const target = await resolveWorkflowTarget(inputPath);
      const workflowFiles = await collectWorkflowFiles(target);
      logger.log(renderWorkflowSelection(target.repoRoot, workflowFiles));
      emitTiming("show-workflows", showWorkflowsStartedAt);
      emitTiming("runCli", cliStartedAt);
      return 0;
    }

    const analyzeOptions = {
      cwd,
      targetPath: options.targetPath,
      topCount: options.top,
      mode: options.mode,
      workflowOnly: options.workflowOnly,
      repositoryOnly: options.repositoryOnly,
      repositoryVisibility: options.repositoryVisibility,
    } as const;
    let report = await analyzeRepository(analyzeOptions);

    for (const warning of report.analysisWarnings) {
      if (warning.kind === "parser-error" || warning.kind === "orb-unresolved") {
        logger.error(`Warning: ${warning.message}`);
      }
    }

    if (options.fix || options.diff) {
      const target = await resolveWorkflowTarget(path.resolve(cwd, options.targetPath));
      const outcome = await applySuggestedEdits(report.findings, target.repoRoot, {
        write: options.fix,
      });
      if (options.diff) {
        logger.log(outcome.diff || "No fixable findings.");
        emitTiming("runCli", cliStartedAt);
        return failsOnFindings(
          report.findings.map((finding) => finding.severity),
          options.failOn,
        )
          ? 1
          : 0;
      }
      if (outcome.applied > 0) {
        report = await analyzeRepository(analyzeOptions);
      }
    }

    const noColor = process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "";
    const isTty = process.stdout.isTTY && !noColor;
    logger.log(
      renderReport(report, options.format, {
        findingsOnly: options.findingsOnly,
        topCount: options.top,
        topCountExplicit: options.topSpecified,
        mode: options.mode,
        showAllLocations: options.showAllLocations,
        hyperlinks: isTty,
        colors: isTty,
        cwd: isTty ? cwd : undefined,
      }),
    );
    emitTiming("runCli", cliStartedAt);
    return failsOnFindings(
      report.findings.map((finding) => finding.severity),
      options.failOn,
    )
      ? 1
      : 0;
  } catch (error) {
    logger.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}
