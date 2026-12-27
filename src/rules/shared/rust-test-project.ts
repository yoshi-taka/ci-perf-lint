import path from "node:path";
import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import { collectRustSignals } from "../../repository-signals/tooling/other.ts";
import { cargoProjectIndex, cargoRelativePath, type CargoWorkspace } from "../../cargo-projects.ts";
import type { RepositorySignals } from "../../repository-signals/types.ts";
import {
  getNode,
  type WorkflowDocument,
  type WorkflowJob,
  type WorkflowStep,
} from "../../workflow.ts";
import { isMap } from "../../yaml/index.ts";
import { cargoCommandWords } from "./cargo-command.ts";
import { collectStepMakefileRecipes } from "./makefile-recipes.ts";
import { expandMatrixCombinations } from "./matrix-expansion.ts";
import { shellInvocations } from "./shell-invocations.ts";
import {
  workflowHasUnmodeledShell,
  workflowStepEnv,
  workflowWorkingDirectory,
} from "./workflow-command-context.ts";

/** Literal same-repository cwd, not a Cargo workspace owner yet. */
export function rustWorkflowDirectory(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
): string | undefined {
  if (
    workflowHasUnmodeledShell(workflow, job, step) ||
    (step.workingDirectoryNode !== undefined && step.workingDirectory === undefined) ||
    (getNode(step.node, "env") !== undefined && !isMap(getNode(step.node, "env"))) ||
    [workflow.parsed?.env, job.raw.env].some(
      (value) =>
        value !== undefined &&
        (value === null || typeof value !== "object" || Array.isArray(value)),
    ) ||
    shellInvocations(step.run ?? "", false).some(([tool]) =>
      ["cd", "pushd", "popd", "source", ".", "eval"].includes(tool ?? ""),
    )
  ) {
    return undefined;
  }
  const checkouts = job.steps.filter((item) => /^actions\/checkout@/.test(item.uses ?? ""));
  const checkoutPath = checkouts[0]?.with?.path ?? ".";
  if (
    checkouts.length > 1 ||
    checkouts[0]?.with?.repository !== undefined ||
    typeof checkoutPath !== "string"
  ) {
    return undefined;
  }
  const checkout = cargoRelativePath(".", checkoutPath);
  const cwd = cargoRelativePath(".", workflowWorkingDirectory(workflow, job, step));
  if (checkout === undefined || cwd === undefined || checkout.includes("*") || cwd.includes("*")) {
    return undefined;
  }
  return checkout === "."
    ? cwd
    : cwd === checkout
      ? "."
      : cwd.startsWith(`${checkout}/`)
        ? cwd.slice(checkout.length + 1)
        : undefined;
}

function invocationUsesNextest(invocation: string[]): boolean {
  const [tool, ...words] = invocation;
  if (tool === "cargo") {
    const cargoWords = cargoCommandWords(invocation);
    if (!cargoWords) {
      return false;
    }
    if (cargoWords[0] === "nextest" || (cargoWords[0] === "miri" && cargoWords[1] === "nextest")) {
      return true;
    }
    if (cargoWords[0] === "install") {
      for (let index = 1; index < cargoWords.length; index++) {
        const word = cargoWords[index]!;
        if (
          [
            "--version",
            "--root",
            "--path",
            "--git",
            "--branch",
            "--tag",
            "--rev",
            "--index",
            "--registry",
            "--target",
            "--target-dir",
            "--features",
            "--jobs",
            "-j",
          ].includes(word)
        ) {
          index++;
        } else if (/^cargo-nextest(?:@.+)?$/.test(word)) {
          return true;
        }
      }
      return false;
    }
    return false;
  }
  return (tool === "nextest" && words[0] === "run") || tool === "cargo-nextest";
}

function textUsesNextest(text: string): boolean {
  return shellInvocations(text).some(invocationUsesNextest);
}

function installActionUsesNextest(step: WorkflowStep): boolean {
  const uses = step.uses ?? "";
  if (!/^taiki-e\/install-action@/i.test(uses)) {
    return false;
  }
  if (/^taiki-e\/install-action@(?:cargo-)?nextest$/i.test(uses)) {
    return true;
  }
  const tools = step.with?.tool;
  const values = Array.isArray(tools) ? tools : [tools];
  return values.some(
    (value) =>
      typeof value === "string" &&
      value.split(/[\s,]+/).some((token) => /^(?:cargo-)?nextest(?:@.*)?$/i.test(token)),
  );
}

/** Visible direct nextest adoption from executable commands or install-action evidence. */
export function stepUsesNextest(step: WorkflowStep): boolean {
  return textUsesNextest(step.run ?? "") || installActionUsesNextest(step);
}

const matrixExpression = /\$\{\{\s*matrix\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

function makefileRunVariants(job: WorkflowJob, run: string): string[] | undefined {
  if (!/\$\{\{\s*matrix\./.test(run)) {
    return [run];
  }
  const strategy = job.raw.strategy;
  if (!strategy || typeof strategy !== "object" || Array.isArray(strategy)) {
    return undefined;
  }
  const combinations = expandMatrixCombinations((strategy as Record<string, unknown>).matrix);
  if (!combinations || combinations.length === 0 || combinations.length > 64) {
    return undefined;
  }
  const variants = new Set<string>();
  for (const combination of combinations) {
    const unresolved: string[] = [];
    const variant = run.replace(matrixExpression, (full, key: string) => {
      const value = combination[key];
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        return String(value);
      }
      unresolved.push(full);
      return full;
    });
    if (unresolved.length === 0) {
      variants.add(variant);
    }
    if (variants.size > 64) {
      return undefined;
    }
  }
  return variants.size > 0 ? [...variants] : undefined;
}

/** Direct nextest evidence or a bounded Makefile recipe reached by the step's make target. */
async function stepUsesNextestIncludingMakefile(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
  scanContext?: RepositoryScanContext,
): Promise<boolean> {
  if (stepUsesNextest(step)) {
    return true;
  }
  if (!scanContext || !step.run || !/\b(?:make|gmake)\b/.test(step.run)) {
    return false;
  }
  const variants = makefileRunVariants(job, step.run);
  if (!variants) {
    return false;
  }
  for (const run of variants) {
    const recipes = await collectStepMakefileRecipes(
      workflow,
      job,
      run === step.run ? step : { ...step, run },
      scanContext,
    );
    if (recipes.some(textUsesNextest)) {
      return true;
    }
  }
  return false;
}

export async function workflowUsesNextestAdoption(
  workflow: WorkflowDocument,
  scanContext?: RepositoryScanContext,
): Promise<boolean> {
  for (const job of workflow.jobs) {
    if (job.usesReusableWorkflow) {
      continue;
    }
    for (const step of job.steps) {
      if (await stepUsesNextestIncludingMakefile(workflow, job, step, scanContext)) {
        return true;
      }
    }
  }
  return false;
}

/** Shared CI owner reader. Test mode additionally abstains on custom targets/runners. */
export function createRustTestProjectReader(scan: RepositoryScanContext, allowTargeted = false) {
  const index = cargoProjectIndex(scan);
  const configurations = new Map<
    string,
    Promise<
      | {
          directory: string;
          workspace: CargoWorkspace;
          signals: RepositorySignals["rust"];
        }
      | undefined
    >
  >();
  return async (
    workflow: WorkflowDocument,
    job: WorkflowJob,
    step: WorkflowStep,
    args: string[],
  ) => {
    if (!allowTargeted) {
      const env = workflowStepEnv(workflow, job, step);
      const priorTargetWrite = job.steps
        .slice(0, job.steps.indexOf(step))
        .some(
          (earlier) =>
            (earlier.run ?? "").includes("GITHUB_ENV") &&
            /\b(?:CARGO_BUILD_TARGET|CARGO_TARGET_\w+_RUNNER)\b/.test(earlier.run ?? ""),
        );
      if (
        priorTargetWrite ||
        Object.keys(env).some(
          (key) => key === "CARGO_BUILD_TARGET" || /^CARGO_TARGET_.+_RUNNER$/.test(key),
        ) ||
        args.some((arg) => arg === "--target" || arg.startsWith("--target=")) ||
        /\b(?:CARGO_BUILD_TARGET|CARGO_TARGET_\w+_RUNNER)\s*=/.test(step.run ?? "")
      ) {
        return undefined;
      }
    }
    const cwd = rustWorkflowDirectory(workflow, job, step);
    if (cwd === undefined) {
      return undefined;
    }
    const selectors: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "--manifest-path") {
        const value = args[++i];
        if (value === undefined) {
          return undefined;
        }
        selectors.push(value);
      } else if (args[i]?.startsWith("--manifest-path=")) {
        selectors.push(args[i]!.slice("--manifest-path=".length));
      }
    }
    if (selectors.length > 1) {
      return undefined;
    }
    const manifest = selectors[0];
    const target = manifest === undefined ? cwd : cargoRelativePath(cwd, manifest);
    if (
      target === undefined ||
      target.includes("*") ||
      (manifest !== undefined && path.posix.basename(target) !== "Cargo.toml")
    ) {
      return undefined;
    }
    const workspace = await index.resolve(
      manifest === undefined ? target : path.posix.dirname(target),
      manifest !== undefined,
    );
    if (!workspace) {
      return undefined;
    }
    let configuration = configurations.get(workspace.directory);
    if (!configuration) {
      configuration = (async () => {
        if (!allowTargeted) {
          for (const filename of [".config/nextest.toml", "nextest.toml"]) {
            const relative = path.posix.join(workspace.directory, filename);
            if ((await scan.pathExists(scan.resolve(relative))) && !(await index.owned(relative))) {
              return undefined;
            }
          }
        }
        return {
          directory: workspace.directory,
          workspace,
          signals: await collectRustSignals(scan, workspace.directory),
        };
      })();
      configurations.set(workspace.directory, configuration);
    }
    return configuration;
  };
}
