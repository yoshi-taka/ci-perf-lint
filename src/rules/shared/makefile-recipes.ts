import path from "node:path";
import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../../workflow.ts";
import { collectMakeBuildCommands, type MakeBuildCommand } from "./make-build-commands.ts";
import {
  collectRecipeChain,
  expandMakefileExpression,
  parseMakefile,
  type ParsedMakefile,
} from "./makefile-parser.ts";
import { workflowStepEnv, workflowWorkingDirectory } from "./workflow-command-context.ts";

function getRepoRoot(workflow: WorkflowDocument): string {
  const relDir = path.dirname(workflow.relativePath);
  const upCount = relDir === "." ? 0 : relDir.split("/").length;
  const parts = Array.from({ length: upCount }, () => "..");
  return path.resolve(path.dirname(workflow.path), ...parts);
}

/** Resolves the Makefile a make command would read, merging one include level. */
export async function loadMakefileForMakeCommand(
  workflow: WorkflowDocument,
  command: MakeBuildCommand,
  scanContext?: RepositoryScanContext,
): Promise<ParsedMakefile | null> {
  // --eval (customMakefile without a captured filename) can inject arbitrary
  // make content; treat it as opaque.
  if (
    !scanContext ||
    command.targets.length === 0 ||
    (command.customMakefile && !command.makefile)
  ) {
    return null;
  }

  const repoRoot = getRepoRoot(workflow);
  if (path.posix.isAbsolute(command.directory ?? "")) {
    return null;
  }
  if (command.directory === ".." || command.directory?.startsWith("../")) {
    return null;
  }
  const dir =
    command.directory === undefined ? repoRoot : path.resolve(repoRoot, command.directory);

  const parsed = await scanContext.parseMakefileAtDir(dir, command.makefile);
  if (!parsed) {
    return null;
  }

  for (const inc of parsed.includes) {
    const incPath = path.resolve(dir, inc.trim());
    const incContent = await scanContext.readTextFileOrWarn(incPath);
    if (incContent === undefined) {
      continue;
    }

    const incParsed = parseMakefile(incContent);
    for (const [k, v] of incParsed.targets) {
      if (!parsed.targets.has(k)) {
        parsed.targets.set(k, v);
      }
    }
    for (const [k, v] of incParsed.variables) {
      if (!parsed.variables.has(k)) {
        parsed.variables.set(k, v);
      }
    }
    for (const [k, v] of incParsed.prereqs) {
      if (!parsed.prereqs.has(k)) {
        parsed.prereqs.set(k, v);
      }
    }
  }

  return parsed;
}

function stripRecipePrefix(line: string): string {
  return line.replace(/^[\t ]*[@+-]+(?=[\w$(])/, "");
}

/** Variable-expanded recipe lines a `make <targets>` invocation would run. */
function expandedRecipesForTargets(parsed: ParsedMakefile, targets: readonly string[]): string[] {
  const recipes: string[] = [];
  for (const target of targets) {
    for (const recipe of collectRecipeChain(target, parsed)) {
      recipes.push(
        expandMakefileExpression(recipe, parsed.variables)
          .split("\n")
          .map(stripRecipePrefix)
          .join("\n"),
      );
    }
  }
  return recipes;
}

/** Variable-expanded recipes per make invocation, keeping its working directory. */
export async function collectStepMakefileRecipeGroups(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
  scanContext?: RepositoryScanContext,
): Promise<{ directory?: string; recipes: string[] }[]> {
  if (!scanContext || !step.run) {
    return [];
  }
  const groups: { directory?: string; recipes: string[] }[] = [];
  for (const command of collectMakeBuildCommands(
    step.run,
    workflowStepEnv(workflow, job, step),
    workflowWorkingDirectory(workflow, job, step),
  )) {
    if (command.kind !== "make") {
      continue;
    }
    const parsed = await loadMakefileForMakeCommand(workflow, command, scanContext);
    if (!parsed) {
      continue;
    }
    const recipes = expandedRecipesForTargets(parsed, command.targets);
    if (recipes.length > 0) {
      groups.push({ directory: command.directory, recipes });
    }
  }
  return groups;
}

/** Variable-expanded recipes behind every make invocation in a step's run text. */
export async function collectStepMakefileRecipes(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
  scanContext?: RepositoryScanContext,
): Promise<string[]> {
  const groups = await collectStepMakefileRecipeGroups(workflow, job, step, scanContext);
  return groups.flatMap((group) => group.recipes);
}
