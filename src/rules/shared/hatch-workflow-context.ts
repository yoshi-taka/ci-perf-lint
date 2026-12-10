import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import {
  getMapValue,
  getNode,
  type WorkflowDocument,
  type WorkflowJob,
  type WorkflowStep,
} from "../../workflow.ts";
import { isMap } from "../../yaml/index.ts";
import { hatchStepCommands } from "./hatch-command-context.ts";
import {
  createHatchProjectReader,
  hatchEnvironmentUsesUv,
  hatchLiteralDirectory,
} from "./hatch-project-config.ts";
import { textRunsTool } from "./tool-command-evidence.ts";
import {
  workflowHasUnmodeledShell,
  workflowStepEnv,
  workflowWorkingDirectory,
} from "./workflow-command-context.ts";

const relevantEnvironment = [
  "HATCH_ENV_TYPE_VIRTUAL_UV_PATH",
  "HATCH_ENV",
  "HATCH_PROJECT",
  "HATCH_CONFIG",
];

interface HatchWorkflowCandidate {
  job: WorkflowJob;
  step: WorkflowStep;
  directory: string;
  selected: string;
}

function hasUnknownDirectory(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
): boolean {
  if (step.workingDirectoryNode && step.workingDirectory === undefined) {
    return true;
  }
  return [workflow.parsed, job.raw].some((raw) => {
    const defaults = raw?.defaults;
    if (defaults === undefined) {
      return false;
    }
    if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)) {
      return true;
    }
    const run = (defaults as Record<string, unknown>).run;
    if (run === undefined) {
      return false;
    }
    if (!run || typeof run !== "object" || Array.isArray(run)) {
      return true;
    }
    const directory = (run as Record<string, unknown>)["working-directory"];
    return directory !== undefined && typeof directory !== "string";
  });
}

/** Job-isolated runtime overrides; unresolved writes stay unknown, never root defaults. */
export async function collectHatchWorkflowCandidates(
  workflow: WorkflowDocument,
  scan: RepositoryScanContext,
): Promise<HatchWorkflowCandidate[]> {
  const result: HatchWorkflowCandidate[] = [];
  if (
    !workflow.jobs.some((job) => job.steps.some((step) => textRunsTool(step.run ?? "", "hatch")))
  ) {
    return result;
  }
  const readProject = createHatchProjectReader(scan);
  for (const job of workflow.jobs) {
    const checkouts = job.steps.filter((step) => /^actions\/checkout@/.test(step.uses ?? ""));
    const checkoutPath = checkouts[0]?.with?.path ?? ".";
    const checkout =
      checkouts.length > 1 ||
      checkouts[0]?.with?.repository !== undefined ||
      typeof checkoutPath !== "string"
        ? undefined
        : hatchLiteralDirectory(checkoutPath);
    if (checkout === undefined) {
      continue;
    }
    const runtime: Record<string, unknown> = {};
    for (const step of job.steps) {
      const text = step.run ?? "";
      // This is uncertainty tracking, not execution of shell substitutions/branches.
      if (text.includes("GITHUB_ENV")) {
        for (const key of relevantEnvironment) {
          if (new RegExp(`\\b${key}\\b`).test(text)) {
            runtime[key] = undefined;
          }
        }
      }
      if (!textRunsTool(text, "hatch") || workflowHasUnmodeledShell(workflow, job, step)) {
        continue;
      }
      if (
        [workflow.parsed?.env, job.raw.env].some(
          (value) =>
            value !== undefined &&
            (value === null || typeof value !== "object" || Array.isArray(value)),
        ) ||
        (getNode(step.node, "env") !== undefined && !isMap(getNode(step.node, "env"))) ||
        hasUnknownDirectory(workflow, job, step)
      ) {
        continue;
      }
      const env = {
        ...workflowStepEnv(workflow, job, step),
        ...runtime,
        ...getMapValue(step.node, "env"),
      };
      const commands = hatchStepCommands(text, env);
      const cwd = hatchLiteralDirectory(workflowWorkingDirectory(workflow, job, step));
      const relative =
        cwd === undefined
          ? undefined
          : checkout === "."
            ? cwd
            : cwd === checkout
              ? "."
              : cwd.startsWith(`${checkout}/`)
                ? cwd.slice(checkout.length + 1)
                : undefined;
      if (!commands || relative === undefined) {
        continue;
      }
      for (const command of commands) {
        if (
          ["HATCH_PROJECT", "HATCH_CONFIG"].some((key) => Object.hasOwn(command.environment, key))
        ) {
          continue;
        }
        const uvPath = command.environment.HATCH_ENV_TYPE_VIRTUAL_UV_PATH;
        if (
          Object.hasOwn(command.environment, "HATCH_ENV_TYPE_VIRTUAL_UV_PATH") &&
          (typeof uvPath !== "string" || uvPath !== "")
        ) {
          continue;
        }
        const project = await readProject(relative);
        if (!project || hatchEnvironmentUsesUv(project, command.selected) !== false) {
          continue;
        }
        result.push({ job, step, directory: project.directory, selected: command.selected });
        break;
      }
      if (result.at(-1)?.job === job) {
        break;
      }
    }
  }
  return result;
}
