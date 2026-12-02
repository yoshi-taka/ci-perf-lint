import { realpath } from "node:fs/promises";
import path from "node:path";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import { parseDocument } from "./yaml.ts";
import { sourceConfigRecord, sourceGlob } from "./repository-diagnostics/source-config.ts";

const ignoredDirectories = new Set([
  "fixtures",
  "__fixtures__",
  "generated",
  "__generated__",
  "out",
  ".output",
  ".cache",
  ".yarn",
  ".pnpm",
]);

/** Root plus declared workspaces only; never infer packages from nested manifests.
 * Supports literal paths, * and **, with exclusions taking precedence.
 * Invalid/unsupported declarations retain only the root and emit a warning.
 */
export async function discoverWorkspacePackageJsonPaths(
  context: RepositoryScanContext,
): Promise<readonly string[]> {
  const root = await context.loadPackageJson();
  const result = (await context.pathExists(root.path)) ? ["package.json"] : [];
  const patterns: unknown[] = [];
  const workspaces = root.value?.workspaces;
  if (workspaces !== undefined) {
    const packages = Array.isArray(workspaces)
      ? workspaces
      : sourceConfigRecord(workspaces)?.packages;
    if (!Array.isArray(packages)) {
      context.warn(
        "package.json",
        "Workspace discovery incomplete: invalid workspaces declaration.",
      );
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
      context.warn(
        "pnpm-workspace.yaml",
        "Workspace discovery incomplete: invalid, unreadable or unsupported workspace file.",
      );
      return result;
    }
  }

  if (
    patterns.length > 512 ||
    patterns.some((pattern) => {
      if (typeof pattern !== "string") {
        return true;
      }
      const value = pattern.replace(/^!/, "");
      return (
        value.length === 0 ||
        value.startsWith("/") ||
        /^[A-Za-z]:/.test(value) ||
        value.includes("!") ||
        !sourceGlob(value)
      );
    })
  ) {
    context.warn(
      "package.json",
      "Workspace discovery incomplete: unsupported workspace patterns (expected literal paths, * or **; at most 512 patterns).",
    );
    return result;
  }
  const positive = (patterns as string[])
    .filter((pattern) => !pattern.startsWith("!"))
    .map((pattern) => sourceGlob(pattern)!);
  if (positive.length === 0) {
    return result;
  }
  const negative = (patterns as string[])
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => sourceGlob(pattern.slice(1))!);
  const candidates = await context.walkFiles(".", {
    cacheKey: "declared-workspace-package-json",
    ignoredDirectories,
    include: (file) => {
      if (path.posix.basename(file) !== "package.json" || file === "package.json") {
        return false;
      }
      const directory = path.posix.dirname(file);
      return (
        positive.some((pattern) => pattern.test(directory)) &&
        !negative.some((pattern) => pattern.test(directory))
      );
    },
  });
  if (candidates.length > 2048) {
    context.warn(
      "package.json",
      "Workspace discovery incomplete: more than 2048 workspace manifests; child packages skipped.",
    );
    return result;
  }
  const realRoot = await realpath(context.repoRoot);
  for (const file of candidates.sort()) {
    const resolved = await realpath(context.resolve(file)).catch(() => undefined);
    if (resolved === undefined) {
      context.warn(file, "Workspace discovery incomplete: could not resolve package manifest.");
      continue;
    }
    const relative = path.relative(realRoot, resolved);
    if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
      context.warn(file, "Workspace manifest outside the repository was skipped.");
      continue;
    }
    result.push(file);
  }
  return result;
}
