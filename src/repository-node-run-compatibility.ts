import path from "node:path";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import type { WorkflowDocument } from "./workflow.ts";
import { getSetupActionKind } from "./rules/shared/workflow-setup-actions.ts";
import { versionSpecIsBelow } from "./repository-dependency-versions.ts";

/** Prove a >=22 lower bound for every alternative in a small semver subset.
 * Unknown/alias/prerelease constraints do not establish safe replacement.
 * No declaration remains unknown, rather than becoming an implicit Node pin.
 */
function requiresNode22(spec: unknown): boolean {
  if (typeof spec !== "string" || spec.length > 512 || spec.trim() === "") {
    return false;
  }
  return spec.split("||").every((alternative) => {
    let branch = alternative
      .trim()
      .replace(/^(\d+(?:\.\d+){0,2})\s+-\s+(\d+(?:\.\d+){0,2})$/, ">=$1 <=$2")
      .replace(/([<>]=?|[=~^])\s+(?=v?\d)/g, "$1")
      .replace(/([<>]=?|=)v(?=\d)/g, "$1")
      .replace(/(\d+(?:\.\d+)?)\.[xX*](?=\s|$)/g, "$1");
    // Semver >21 excludes the complete 21.x line, unlike >21.0.0.
    branch = branch.replace(
      /(^|\s)>(\d+)(?=\s|$)/g,
      (_match, space: string, major: string) => `${space}>=${Number(major) + 1}`,
    );
    // Reuse the existing bounded range evaluator, which expects compound
    // comparators. Adding the universal stable lower bound changes no versions.
    if (/^[<>]=?\d+(?:\.\d+){0,2}$/.test(branch)) {
      branch += " >=0.0.0";
    }
    return versionSpecIsBelow(branch, [22, 0, 0]) === false;
  });
}

/** A package script can also be called by an older CI lane. Conservatively
 * retain npm when a visible setup-node pin/matrix still admits an older Node.
 * This is repository-wide evidence, not package-to-workflow reachability.
 */
export function workflowsAllowNodeRun(workflows: WorkflowDocument[]): boolean {
  return workflows.every((workflow) =>
    workflow.jobs.every((job) => {
      if (job.raw.if === false || job.raw.if === "false") {
        return true;
      }
      return job.steps.every((step) => {
        if (getSetupActionKind(step) !== "node" || step.with?.["node-version"] === undefined) {
          return true;
        }
        const version = step.with["node-version"];
        const reference =
          typeof version === "string"
            ? /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/.exec(version)
            : undefined;
        if (!reference) {
          return (
            (typeof version === "string" || typeof version === "number") &&
            requiresNode22(String(version))
          );
        }
        const matrix = (job.raw.strategy as { matrix?: Record<string, unknown> } | undefined)
          ?.matrix;
        const values = matrix?.[reference[1]!];
        const includes = Array.isArray(matrix?.include) ? matrix.include : [];
        const versions = [
          ...(Array.isArray(values) ? values : []),
          ...includes.flatMap((entry) =>
            entry && typeof entry === "object" && reference[1]! in entry
              ? [(entry as Record<string, unknown>)[reference[1]!]]
              : [],
          ),
        ];
        return (
          versions.length > 0 &&
          versions.every(
            (value) =>
              (typeof value === "string" || typeof value === "number") &&
              requiresNode22(String(value)),
          )
        );
      });
    }),
  );
}

/** Known older support/runtime constraints veto package-script replacement.
 * Both engines and version files matter: a modern pin doesn't drop older
 * versions still admitted by engines. Sibling packages never supply evidence.
 */
export async function packageAllowsNodeRun(
  context: RepositoryScanContext,
  manifestPath: string,
  packageJson: Record<string, unknown>,
): Promise<boolean> {
  const ownEngines = packageJson.engines as Record<string, unknown> | undefined;
  const root =
    manifestPath === "package.json" ? packageJson : (await context.loadPackageJson()).value;
  const inheritedEngines = root?.engines as Record<string, unknown> | undefined;
  const engine = ownEngines?.node ?? inheritedEngines?.node;
  if (engine !== undefined && !requiresNode22(engine)) {
    return false;
  }
  let directory = path.posix.dirname(manifestPath);
  const seen = new Set<string>();
  for (;;) {
    for (const name of [".node-version", ".nvmrc"]) {
      if (seen.has(name)) {
        continue;
      }
      const file = context.resolve(directory, name);
      if (await context.pathExists(file)) {
        seen.add(name);
        const value = await context.readTextFileOrWarn(file);
        if (!requiresNode22(value?.trim())) {
          return false;
        }
      }
    }
    if (directory === ".") {
      return true;
    }
    directory = path.posix.dirname(directory);
  }
}
