import { realpath } from "node:fs/promises";
import path from "node:path";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import type { AnalysisWarning } from "./types.ts";
import { parseDocument } from "./yaml/index.ts";
import { sourceConfigRecord } from "./repository-diagnostics/source-config.ts";
import { workspacePatterns, type WorkspacePattern } from "./repository-workspace-patterns.ts";
import { workspaceManifestFiles } from "./repository-workspace-files.ts";

/** Root plus declared workspaces only; never infer packages from nested manifests.
 * Supports literal paths, *, ** and brace alternatives, with exclusions first.
 * Unsupported positives warn but retain supported patterns; unknown exclusions
 * retain only root rather than risk recommending changes to excluded packages.
 */
export async function discoverWorkspacePackageJsonPaths(
  context: RepositoryScanContext,
  warnings: AnalysisWarning[] = context.warnings,
): Promise<readonly string[]> {
  const warn = (source: string, message: string) => {
    const warning = { kind: "scan-warning" as const, source, message };
    warnings.push(warning);
    if (warnings !== context.warnings) {
      context.warnings.push(warning);
    }
  };
  const root = await context.loadPackageJson();
  const result = (await context.pathExists(root.path)) ? ["package.json"] : [];
  const patterns: unknown[] = [];
  const workspaces = root.value?.workspaces;
  if (workspaces !== undefined) {
    const packages = Array.isArray(workspaces)
      ? workspaces
      : sourceConfigRecord(workspaces)?.packages;
    if (!Array.isArray(packages)) {
      warn("package.json", "Workspace discovery incomplete: invalid workspaces declaration.");
      return result;
    }
    patterns.push(...packages);
  }

  const pnpmPath = context.resolve("pnpm-workspace.yaml");
  if (await context.pathExists(pnpmPath)) {
    try {
      const text = await context.readTextFileOrWarn(pnpmPath);
      if (text === undefined || Buffer.byteLength(text) > 262_144) {
        throw new Error("Unreadable or oversized workspace file");
      }
      const document = parseDocument(text);
      if (document.errors.length || document.warnings.length) {
        throw new Error("Unsupported workspace syntax");
      }
      const config = sourceConfigRecord(document.toJS({ maxAliasCount: 20 }));
      // pnpm also uses this file for catalogs/settings without a packages list.
      const packages = config?.packages;
      if (!config || (packages !== undefined && !Array.isArray(packages))) {
        throw new Error("Invalid packages list");
      }
      if (Array.isArray(packages)) {
        patterns.push(...packages);
      }
    } catch {
      warn(
        "pnpm-workspace.yaml",
        "Workspace discovery incomplete: invalid, unreadable or unsupported workspace file.",
      );
      return result;
    }
  }

  if (patterns.length > 512 || patterns.some((pattern) => typeof pattern !== "string")) {
    warn(
      "package.json",
      "Workspace discovery incomplete: unsupported workspace patterns (expected strings; at most 512 patterns).",
    );
    return result;
  }
  const positive: WorkspacePattern[] = [];
  const negative: WorkspacePattern[] = [];
  for (const pattern of patterns as string[]) {
    const excluded = pattern.startsWith("!");
    const compiled = workspacePatterns(excluded ? pattern.slice(1) : pattern, excluded);
    if (!compiled || positive.length + negative.length + compiled.length > 512) {
      warn(
        "package.json",
        "Workspace discovery incomplete: unsupported workspace pattern or expansion limit (expected literal paths, *, ** or brace alternatives).",
      );
      if (excluded) {
        return result;
      }
      continue;
    }
    (excluded ? negative : positive).push(...compiled);
  }
  if (positive.length === 0) {
    return result;
  }
  const candidates = await workspaceManifestFiles(context, positive, negative, warn);
  if (candidates.length > 2048) {
    warn(
      "package.json",
      "Workspace discovery incomplete: more than 2048 workspace manifests; child packages skipped.",
    );
    return result;
  }
  const realRoot = await realpath(context.repoRoot);
  for (const file of candidates.sort()) {
    const resolved = await realpath(context.resolve(file)).catch(() => undefined);
    if (resolved === undefined) {
      warn(file, "Workspace discovery incomplete: could not resolve package manifest.");
      continue;
    }
    const relative = path.relative(realRoot, resolved);
    if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
      warn(file, "Workspace manifest outside the repository was skipped.");
      continue;
    }
    result.push(file);
  }
  return result;
}
