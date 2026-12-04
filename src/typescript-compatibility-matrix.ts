import path from "node:path";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import type { CompatibilityTestEvidence } from "./types.ts";
import type { WorkflowDocument, WorkflowJob } from "./workflow.ts";
import { getNode } from "./workflow.ts";
import { shellCommands } from "./rules/shared/command-patterns.ts";
import { effectiveStepEnvironment } from "./rules/shared/workflow-env.ts";
import { getRunsOnSpec } from "./rules/shared/runs-on-facts.ts";
import {
  workflowHasUnmodeledShell,
  workflowWorkingDirectory,
} from "./rules/shared/workflow-command-context.ts";

type MatrixRow = Record<string, string>;
const maxMatrixRows = 64;
const exactVersion = /^\d+\.\d+\.\d+$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function literal(value: unknown): string | undefined {
  return (typeof value === "string" || typeof value === "number") &&
    /^[\w./+-]+$/.test(String(value))
    ? String(value)
    : undefined;
}

function matrixRows(job: WorkflowJob): MatrixRow[] {
  const matrix = record(record(job.raw.strategy).matrix);
  if (matrix.exclude !== undefined) {
    return [];
  }
  const axes = Object.entries(matrix).filter(([key]) => key !== "include");
  if (matrix.include !== undefined) {
    // Mixed include/axes have patch-and-append semantics; do not approximate them.
    if (axes.length || !Array.isArray(matrix.include) || matrix.include.length > maxMatrixRows) {
      return [];
    }
    const rows: MatrixRow[] = [];
    for (const entry of matrix.include) {
      const fields = Object.entries(record(entry));
      if (!fields.length || fields.some(([, value]) => literal(value) === undefined)) {
        return [];
      }
      rows.push(Object.fromEntries(fields.map(([key, value]) => [key, String(value)])));
    }
    return rows;
  }
  if (!axes.length) {
    return [];
  }
  let rows: MatrixRow[] = [{}];
  for (const [key, values] of axes) {
    if (
      !Array.isArray(values) ||
      !values.length ||
      values.some((value) => literal(value) === undefined) ||
      rows.length * values.length > maxMatrixRows
    ) {
      return [];
    }
    rows = rows.flatMap((row) => values.map((value) => ({ ...row, [key]: String(value) })));
  }
  return rows;
}

function substitute(text: string, row: MatrixRow): string {
  return text.replace(
    /\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g,
    (original, key: string) => row[key] ?? original,
  );
}

function simpleCommand(text: string): string[] | undefined {
  // Do not infer execution through branches, substitutions, redirects or shell scope changes.
  if (/[;&|<>`$()]/.test(text)) {
    return undefined;
  }
  const commands = shellCommands(text);
  return commands.length === 1 ? commands[0] : undefined;
}

function compilerCommand(words: string[] | undefined): boolean {
  return (
    words?.[0] === "tsc" &&
    !words.some(
      (word) =>
        /^(?:--(?:version|help|init|showConfig|listFilesOnly)|-[vh])(?:=|$)/i.test(word) ||
        /(?:^|[=/\\])\.\.(?:[/\\]|$)/.test(word) ||
        word.startsWith("/"),
    )
  );
}

function installedVersion(words: string[]): string | undefined {
  if (
    words[0] !== "npm" ||
    !["install", "i"].includes(words[1] ?? "") ||
    !words.includes("--no-save") ||
    !words.includes("--ignore-scripts")
  ) {
    return undefined;
  }
  const specs = words
    .slice(2)
    .filter((word) => !["--no-save", "--ignore-scripts", "--no-package-lock"].includes(word));
  return specs.length === 1 && /^typescript@\d+\.\d+\.\d+$/.test(specs[0]!)
    ? specs[0]!.slice("typescript@".length)
    : undefined;
}

function scriptName(words: string[]): string | undefined {
  if (words[0] !== "npm") {
    return undefined;
  }
  if (words[1] === "test" && words.length === 2) {
    return "test";
  }
  return words[1] === "run" && words.length === 3 ? words[2] : undefined;
}

async function testedVersions(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  row: MatrixRow,
  context: RepositoryScanContext,
  manifests: ReadonlySet<string>,
): Promise<Map<string, string>> {
  let ownCheckout = false;
  const installed = new Map<string, string>();
  const tested = new Map<string, string>();
  for (const step of job.steps) {
    if (
      getNode(step.node, "if") !== undefined ||
      workflowHasUnmodeledShell(workflow, job, step) ||
      Object.keys(effectiveStepEnvironment(workflow, job, step)).some((key) => key !== "CI")
    ) {
      return new Map();
    }
    if (step.uses) {
      installed.clear();
      if (/^actions\/checkout@/.test(step.uses)) {
        ownCheckout =
          !step.with?.repository && !step.with?.ref && (!step.with?.path || step.with.path === ".");
        tested.clear();
      }
      continue;
    }
    if (!step.run || !ownCheckout) {
      continue;
    }
    const directory = substitute(workflowWorkingDirectory(workflow, job, step), row);
    if (
      !/^[\w./-]+$/.test(directory) ||
      path.posix.isAbsolute(directory) ||
      directory.split("/").includes("..")
    ) {
      installed.clear();
      continue;
    }
    const manifestPath = path.posix.join(directory, "package.json");
    if (!manifests.has(manifestPath)) {
      installed.clear();
      continue;
    }
    if (
      (await context.pathExists(context.resolve(".npmrc"))) ||
      (await context.pathExists(context.resolve(directory, ".npmrc")))
    ) {
      return new Map();
    }
    const words = simpleCommand(substitute(step.run, row));
    if (!words) {
      installed.clear();
      continue;
    }
    const version = installedVersion(words);
    if (version) {
      // A literal pin unrelated to the matrix is not a compatibility version axis.
      const axes = [...step.run.matchAll(/typescript@\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g)];
      if (axes.some((match) => row[match[1]!] === version)) {
        installed.set(manifestPath, version);
      } else {
        installed.clear();
      }
      continue;
    }
    const current = installed.get(manifestPath);
    const name = scriptName(words);
    if (current && name) {
      const manifest = (await context.loadPackageJson(manifestPath)).value;
      const scripts = record(manifest?.scripts);
      const script = scripts[name];
      // Lifecycle hooks may replace the just-installed compiler.
      if (
        !scripts[`pre${name}`] &&
        !scripts[`post${name}`] &&
        typeof script === "string" &&
        compilerCommand(simpleCommand(script))
      ) {
        tested.set(manifestPath, current);
        continue;
      }
    }
    installed.clear();
  }
  return tested;
}

/** Bounded, literal, package-local version installation followed by an actual compiler script. */
export async function collectTypeScriptCompatibilityTests(
  workflows: readonly WorkflowDocument[],
  context: RepositoryScanContext,
): Promise<Map<string, CompatibilityTestEvidence[]>> {
  const manifests = new Set(
    (await context.workspacePackageJsonPaths()).map((filePath) =>
      path.relative(context.repoRoot, path.resolve(context.repoRoot, filePath)).replace(/\\/g, "/"),
    ),
  );
  const evidence = new Map<string, CompatibilityTestEvidence[]>();
  for (const workflow of workflows) {
    for (const job of workflow.jobs) {
      const runner = getRunsOnSpec(job);
      if (
        job.usesReusableWorkflow ||
        getNode(job.node, "if") !== undefined ||
        job.raw.container !== undefined ||
        !runner.isStandardHosted ||
        (!runner.isUbuntu && !runner.isMacos)
      ) {
        continue;
      }
      const versions = new Map<string, Set<string>>();
      for (const row of matrixRows(job)) {
        for (const [manifestPath, version] of await testedVersions(
          workflow,
          job,
          row,
          context,
          manifests,
        )) {
          const values = versions.get(manifestPath) ?? new Set<string>();
          values.add(version);
          versions.set(manifestPath, values);
        }
      }
      for (const [manifestPath, values] of versions) {
        if (values.size >= 2 && [...values].every((version) => exactVersion.test(version))) {
          const entries = evidence.get(manifestPath) ?? [];
          entries.push({
            tool: "typescript",
            workflow: workflow.relativePath,
            job: job.id,
            versions: [...values].sort(),
          });
          evidence.set(manifestPath, entries);
        }
      }
    }
  }
  return evidence;
}
