import path from "node:path";
import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { RepositoryScanContext } from "../repository-scan-context.ts";
import type { WorkflowDocument, WorkflowJob, WorkflowStep } from "../workflow.ts";
import { getMapValue } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { collectMakeBuildCommands, type MakeBuildCommand } from "./shared/make-build-commands.ts";
import { workflowStepEnv, workflowWorkingDirectory } from "./shared/workflow-command-context.ts";
import { collectRecipeChain, detectInternalParallelTool } from "./shared/makefile-parser.ts";
import { loadMakefileForMakeCommand } from "./shared/makefile-recipes.ts";
import { githubEnvironmentRawValues } from "./shared/shell-environment-evidence.ts";
import { stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";
import { isMap } from "../yaml/index.ts";
import { localCompositeActionSteps } from "../composite-actions.ts";

const meta = {
  id: "missing-make-j-flag",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/missing-make-j-flag.md",
} satisfies RuleMeta;

async function stepTargetIsInternalParallel(
  workflow: WorkflowDocument,
  command: MakeBuildCommand,
  scanContext?: RepositoryScanContext,
): Promise<boolean> {
  const parsed = await loadMakefileForMakeCommand(workflow, command, scanContext);
  if (!parsed) {
    return false;
  }

  // Every named target must resolve to internally parallel work; a mixed
  // invocation keeps the finding so the serial part stays visible.
  const targetRe = /^[-a-zA-Z0-9_./]+$/;
  const targetNames = command.targets.filter((target) => targetRe.test(target));
  if (targetNames.length === 0) {
    return false;
  }
  return targetNames.every((name) => {
    const recipes = collectRecipeChain(name, parsed);
    return recipes.length > 0 && detectInternalParallelTool(recipes, parsed.variables) !== null;
  });
}

const RUNTIME_ENV_NAMES = new Set(["MAKEFLAGS", "GNUMAKEFLAGS", "CMAKE_BUILD_PARALLEL_LEVEL"]);

function applyRuntimeEnvironmentWrite(run: string, runtimeEnv: Record<string, string>): void {
  const updates = githubEnvironmentRawValues(run);
  for (const [name, value] of Object.entries(updates)) {
    if (RUNTIME_ENV_NAMES.has(name)) {
      runtimeEnv[name] = value;
    }
  }
}

function repositoryRoot(
  workflow: WorkflowDocument,
  scanContext: RepositoryScanContext | undefined,
): string {
  return scanContext?.repoRoot ?? path.resolve(path.dirname(workflow.path), "../..");
}

async function applyStepRuntimeEnvironment(
  workflow: WorkflowDocument,
  step: WorkflowStep,
  runtimeEnv: Record<string, string>,
  scanContext?: RepositoryScanContext,
): Promise<void> {
  if (stepIsStaticallyDisabled(step)) {
    return;
  }
  applyRuntimeEnvironmentWrite(step.run ?? "", runtimeEnv);
  if (!step.uses) {
    return;
  }
  const actionSteps = await localCompositeActionSteps(
    repositoryRoot(workflow, scanContext),
    step.uses,
  );
  for (const actionStep of actionSteps) {
    if (!stepIsStaticallyDisabled(actionStep)) {
      applyRuntimeEnvironmentWrite(actionStep.run ?? "", runtimeEnv);
    }
  }
}

interface DelinquentStep {
  step: WorkflowStep;
  kind: "make" | "cmake";
}

async function collectDelinquentSteps(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  scanContext?: RepositoryScanContext,
): Promise<DelinquentStep[]> {
  const result: DelinquentStep[] = [];
  const generators = new Map<string, string | undefined>();
  const runtimeEnv: Record<string, string> = {};
  for (const step of job.steps) {
    const stepEnv = isMap(step.node) ? getMapValue(step.node, "env") : undefined;
    const env = { ...workflowStepEnv(workflow, job, step), ...runtimeEnv, ...stepEnv };
    for (const command of collectMakeBuildCommands(
      step.run ?? "",
      env,
      workflowWorkingDirectory(workflow, job, step),
    )) {
      if (command.kind === "cmake-configure") {
        if (command.directory !== undefined) {
          generators.set(command.directory, command.generator);
        }
        continue;
      }
      if (!command.needsParallel) {
        continue;
      }
      if (
        command.kind === "make" &&
        (await stepTargetIsInternalParallel(workflow, command, scanContext))
      ) {
        continue;
      }
      const generator =
        command.directory === undefined ? undefined : generators.get(command.directory);
      if (
        command.kind === "cmake" &&
        (generator === "Ninja" || generator === "Ninja Multi-Config")
      ) {
        continue;
      }
      if (!result.some((item) => item.step === step && item.kind === command.kind)) {
        result.push({ step, kind: command.kind });
      }
    }
    await applyStepRuntimeEnvironment(workflow, step, runtimeEnv, scanContext);
  }
  return result;
}

function formatSuggestion(delinquent: DelinquentStep[]): string {
  const hasMake = delinquent.some((d) => d.kind === "make");
  const hasCmake = delinquent.some((d) => d.kind === "cmake");

  const parts: string[] = [];
  if (hasMake) {
    parts.push(
      "Add -j$(nproc) to make/gmake or set MAKEFLAGS=-j$(nproc) in workflow/job/step env.",
    );
  }
  if (hasCmake) {
    parts.push(
      "Add -j$(nproc) or --parallel to cmake --build, or set CMAKE_BUILD_PARALLEL_LEVEL in workflow/job/step env.",
    );
  }
  return parts.join(" ");
}

export const missingMakeJFlagRule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext) {
    const findings: Diagnostic[] = [];
    const { scanContext } = context;

    for (const job of workflow.jobs) {
      const delinquent = await collectDelinquentSteps(workflow, job, scanContext);
      if (delinquent.length === 0) {
        continue;
      }

      const firstStep = delinquent[0]!.step;
      const stepNumbers = [...new Set(delinquent.map((d) => job.steps.indexOf(d.step) + 1))];
      const stepList =
        stepNumbers.length === 1 ? `step #${stepNumbers[0]}` : `steps #${stepNumbers.join(", #")}`;

      const kinds = [...new Set(delinquent.map((d) => d.kind))];
      const toolLabel =
        kinds.length > 1
          ? "make/gmake and cmake --build"
          : kinds[0] === "cmake"
            ? "cmake --build"
            : "make/gmake";

      findings.push(
        buildDiagnostic(workflow, meta, firstStep.runNode ?? firstStep.node, {
          message: `Job "${job.id}" runs ${toolLabel} without visible parallel controls in ${stepList}.`,
          why: "No applicable command or environment parallel settings are visible for this build path. Make normally runs serially unless its build configuration supplies parallelism; CMake defaults depend on the native generator. Matching available CPUs can reduce wall time for independent build work.",
          suggestion: formatSuggestion(delinquent),
          measurementHint: "Compare build step duration before and after adding parallel flags.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and add parallelization flags to ${toolLabel} commands.`,
          score: 55,
        }),
      );
    }

    return findings;
  },
};
