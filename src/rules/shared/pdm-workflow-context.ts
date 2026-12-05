import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import {
  getScalarValue,
  type WorkflowDocument,
  type WorkflowJob,
  type WorkflowStep,
} from "../../workflow.ts";
import { textRunsTool } from "./tool-command-evidence.ts";
import { pdmBoolean, pdmStepCommands } from "./pdm-command-context.ts";
import {
  createPdmProjectReader,
  pdmLiteralDirectory,
  type PdmUvSetting,
} from "./pdm-project-config.ts";
import {
  workflowHasUnmodeledShell,
  workflowStepEnv,
  workflowWorkingDirectory,
} from "./workflow-command-context.ts";

interface PdmWorkflowCandidate {
  job: WorkflowJob;
  step: WorkflowStep;
  directory: string;
  explicitlyDisabled: boolean;
}

function checkoutDirectory(job: WorkflowJob): string | undefined {
  const checkouts = job.steps.filter((step) => /^actions\/checkout@/.test(step.uses ?? ""));
  if (checkouts.length > 1 || checkouts[0]?.with?.repository !== undefined) {
    return undefined;
  }
  const directory = checkouts[0]?.with?.path ?? ".";
  return typeof directory === "string" ? pdmLiteralDirectory(directory) : undefined;
}

function hasOpaqueEnvironment(
  workflow: WorkflowDocument,
  job: WorkflowJob,
  step: WorkflowStep,
): boolean {
  return (
    [workflow.parsed?.env, job.raw.env].some(
      (value) =>
        value !== undefined &&
        (value === null || typeof value !== "object" || Array.isArray(value)),
    ) || getScalarValue(step.node, "env") !== undefined
  );
}

/** Each job has isolated mutable config state. Unknown flows never borrow root flags. */
export async function collectPdmWorkflowCandidates(
  workflow: WorkflowDocument,
  scan: RepositoryScanContext,
): Promise<PdmWorkflowCandidate[]> {
  const readProject = createPdmProjectReader(scan);
  const result: PdmWorkflowCandidate[] = [];
  for (const job of workflow.jobs) {
    const checkout = checkoutDirectory(job);
    if (checkout === undefined) {
      continue;
    }
    const local = new Map<string, PdmUvSetting>();
    let global: PdmUvSetting = false;
    let opaque = false;
    let reported = false;
    for (const step of job.steps) {
      const text = step.run ?? "";
      if (!text || reported) {
        continue;
      }
      if (!/\bpdm\b|\bPDM_(?:USE_UV|PROJECT|CONFIG)/.test(text)) {
        continue;
      }
      if (text.includes("GITHUB_ENV") && /PDM_(?:USE_UV|PROJECT|CONFIG)/.test(text)) {
        opaque = true;
      }
      const commands =
        workflowHasUnmodeledShell(workflow, job, step) || hasOpaqueEnvironment(workflow, job, step)
          ? undefined
          : pdmStepCommands(text, workflowStepEnv(workflow, job, step));
      if (!commands) {
        if (textRunsTool(text, "pdm") && /\buse_uv\b/.test(text)) {
          opaque = true;
        }
        continue;
      }
      if (opaque) {
        continue;
      }
      const cwd = pdmLiteralDirectory(workflowWorkingDirectory(workflow, job, step));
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
      for (const command of commands) {
        if (
          ["PDM_PROJECT", "PDM_CONFIG_FILE", "PDM_CONFIG"].some((key) =>
            Object.hasOwn(command.environment, key),
          )
        ) {
          if (command.action === "config" && command.args.includes("use_uv")) {
            opaque = true;
          }
          continue;
        }
        const isConfig = command.action === "config";
        const localWrite = command.args.includes("--local");
        const configArgs = command.args.filter((arg) => arg !== "--local");
        if (isConfig && configArgs[0] === "use_uv" && configArgs.length === 2) {
          const configured = step.if !== undefined ? "unknown" : pdmBoolean(configArgs[1]);
          if (!localWrite) {
            global = configured;
          } else {
            const project = relative === undefined ? undefined : await readProject(relative);
            if (project) {
              local.set(project.directory, configured);
            } else {
              opaque = true;
            }
          }
          continue;
        }
        if (isConfig) {
          if (command.args.includes("use_uv") && command.args.length > 1) {
            opaque = true;
          }
          continue;
        }
        if (
          opaque ||
          relative === undefined ||
          !["install", "sync", "lock", "update", "add", "run"].includes(command.action) ||
          command.args.some((arg) => ["--help", "-h", "--version", "-V", "--dry-run"].includes(arg))
        ) {
          continue;
        }
        const project = await readProject(relative);
        if (!project) {
          continue;
        }
        const fromFile = local.get(project.directory) ?? project.useUv;
        const hasEnv = Object.hasOwn(command.environment, "PDM_USE_UV");
        const enabled = hasEnv
          ? pdmBoolean(command.environment.PDM_USE_UV)
          : fromFile === "unset"
            ? global
            : fromFile;
        if (enabled !== false) {
          continue;
        }
        result.push({ job, step, directory: project.directory, explicitlyDisabled: hasEnv });
        reported = true;
        break;
      }
    }
  }
  return result;
}
