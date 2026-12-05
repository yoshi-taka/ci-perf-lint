import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { RepositoryScanContext } from "../../repository-scan-context.ts";
import { collectRustSignals } from "../../repository-tooling-signals-other.ts";
import type { RepositorySignals } from "../../repository-signals-types.ts";
import {
  getNode,
  type WorkflowDocument,
  type WorkflowJob,
  type WorkflowStep,
} from "../../workflow.ts";
import { isMap } from "../../yaml.ts";
import { shellInvocations } from "./shell-invocations.ts";
import {
  workflowHasUnmodeledShell,
  workflowStepEnv,
  workflowWorkingDirectory,
} from "./workflow-command-context.ts";

interface RustTestProject {
  directory: string;
  signals: RepositorySignals["rust"];
}

function literalDirectory(value: string): string | undefined {
  if (!value || !/^[A-Za-z0-9_@./ -]+$/.test(value) || path.posix.isAbsolute(value)) {
    return undefined;
  }
  const normalized = path.posix.normalize(value);
  return normalized === ".." || normalized.startsWith("../") ? undefined : normalized;
}

/** Resolve CI-referenced standalone projects only; never aggregate sibling adoption. */
export function createRustTestProjectReader(scan: RepositoryScanContext) {
  const cache = new Map<string, Promise<RustTestProject | undefined>>();
  const root = realpath(scan.repoRoot);
  const owned = async (relative: string) => {
    const resolved = await realpath(scan.resolve(relative)).catch(() => undefined);
    return resolved !== undefined && resolved === path.resolve(await root, relative);
  };
  const read = async (start: string, explicit: boolean): Promise<RustTestProject | undefined> => {
    if (
      !(await owned(start)) ||
      !(await stat(scan.resolve(start)).then(
        (entry) => entry.isDirectory(),
        () => false,
      ))
    ) {
      return undefined;
    }
    let directory = start;
    for (let depth = 0; depth < 128; depth++) {
      const manifest = path.posix.join(directory, "Cargo.toml");
      if (await scan.pathExists(scan.resolve(manifest))) {
        if (!(await owned(manifest))) {
          return undefined;
        }
        const text = await scan.readTextFileOrWarn(scan.resolve(manifest));
        if (text === undefined || !/^\s*\[(?:package|workspace)\]\s*(?:#.*)?$/m.test(text)) {
          return undefined;
        }
        // Resolving a member's workspace requires Cargo membership semantics.
        // Do not borrow ancestor flags, or misclassify member-local config as workspace config.
        if (!/^\s*\[workspace\]\s*(?:#.*)?$/m.test(text)) {
          if (/^\s*workspace\s*=|^\s*\[package\.workspace\]/m.test(text)) {
            return undefined;
          }
          let ancestor = directory;
          while (ancestor !== ".") {
            ancestor = path.posix.dirname(ancestor);
            if (await scan.pathExists(scan.resolve(ancestor, "Cargo.toml"))) {
              return undefined;
            }
          }
        }
        for (const filename of [".config/nextest.toml", "nextest.toml"]) {
          const relative = path.posix.join(directory, filename);
          if ((await scan.pathExists(scan.resolve(relative))) && !(await owned(relative))) {
            return undefined;
          }
        }
        return { directory, signals: await collectRustSignals(scan, directory) };
      }
      if (explicit || directory === ".") {
        return undefined;
      }
      directory = path.posix.dirname(directory);
    }
    return undefined;
  };
  return async (
    workflow: WorkflowDocument,
    job: WorkflowJob,
    step: WorkflowStep,
    args: string[],
  ): Promise<RustTestProject | undefined> => {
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
      workflowHasUnmodeledShell(workflow, job, step) ||
      (step.workingDirectoryNode !== undefined && step.workingDirectory === undefined) ||
      (getNode(step.node, "env") !== undefined && !isMap(getNode(step.node, "env"))) ||
      [workflow.parsed?.env, job.raw.env].some(
        (value) =>
          value !== undefined &&
          (value === null || typeof value !== "object" || Array.isArray(value)),
      ) ||
      Object.keys(env).some(
        (key) => key === "CARGO_BUILD_TARGET" || /^CARGO_TARGET_.+_RUNNER$/.test(key),
      ) ||
      args.some((arg) => arg === "--target" || arg.startsWith("--target=")) ||
      /\b(?:CARGO_BUILD_TARGET|CARGO_TARGET_\w+_RUNNER)\s*=/.test(step.run ?? "") ||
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
    const checkout = literalDirectory(checkoutPath);
    const cwd = literalDirectory(workflowWorkingDirectory(workflow, job, step));
    if (checkout === undefined || cwd === undefined) {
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
    if (
      manifest !== undefined &&
      (path.posix.basename(manifest) !== "Cargo.toml" || literalDirectory(manifest) === undefined)
    ) {
      return undefined;
    }
    const target =
      manifest === undefined
        ? cwd
        : literalDirectory(path.posix.join(cwd, path.posix.dirname(manifest)));
    const relative =
      target === undefined
        ? undefined
        : checkout === "."
          ? target
          : target === checkout
            ? "."
            : target.startsWith(`${checkout}/`)
              ? target.slice(checkout.length + 1)
              : undefined;
    if (relative === undefined) {
      return undefined;
    }
    const key = `${manifest !== undefined}:${relative}`;
    let result = cache.get(key);
    if (!result) {
      result = read(relative, manifest !== undefined);
      cache.set(key, result);
    }
    return result;
  };
}
