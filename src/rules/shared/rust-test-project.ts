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

/** Job-local nextest adoption from executable commands or install-action evidence. */
export function stepUsesNextest(step: WorkflowStep): boolean {
  return (
    shellInvocations(step.run ?? "").some(([tool, ...words]) => {
      if (tool === "cargo" && words[0]?.startsWith("+")) {
        words = words.slice(1);
      }
      if (tool === "cargo" && words[0] === "install") {
        for (let index = 1; index < words.length; index++) {
          const word = words[index]!;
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
      }
      return (
        (tool === "cargo" && words[0] === "nextest") ||
        (tool === "nextest" && words[0] === "run") ||
        tool === "cargo-nextest"
      );
    }) || /^taiki-e\/install-action@(?:cargo-)?nextest$/.test(step.uses ?? "")
  );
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
