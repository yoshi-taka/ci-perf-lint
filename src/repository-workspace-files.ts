import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import { workspacePatternMatches, type WorkspacePattern } from "./repository-workspace-patterns.ts";

// Root-wide ** scans keep the existing noise policy. An explicit path prefix
// such as packages/** must not erase a real package just because it is named
// out, generated or fixtures.
const broadIgnoredDirectories = new Set([
  "fixtures",
  "__fixtures__",
  "generated",
  "__generated__",
  "out",
  ".output",
  ".cache",
  ".yarn",
  ".pnpm",
  "vendor",
  "dist",
  "build",
  ".next",
  ".turbo",
  "coverage",
  ".nuxt",
  "target",
  ".gradle",
  "__pycache__",
  ".venv",
  "venv",
  ".tox",
  ".terraform",
]);
const alwaysIgnoredDirectories = new Set([".git", "node_modules"]);
const MAX_DIRECTORIES = 20_000;

export async function workspaceManifestFiles(
  context: RepositoryScanContext,
  positive: WorkspacePattern[],
  negative: WorkspacePattern[],
  warn: (source: string, message: string) => void,
): Promise<string[]> {
  const realRoot = await realpath(context.repoRoot);
  const candidates = new Set<string>();
  let directories = 0;
  const roots = [...new Set(positive.map((pattern) => pattern.root))].sort();
  for (const root of roots) {
    // Reject dependency/metadata roots even when explicitly named.
    if (root.split("/").some((part) => alwaysIgnoredDirectories.has(part))) {
      continue;
    }
    const stack = [{ directory: root, ancestors: new Set<string>() }];
    while (stack.length) {
      const { directory, ancestors } = stack.pop()!;
      if (negative.some((pattern) => workspacePatternMatches(pattern, directory))) {
        continue;
      }
      const resolved = await realpath(context.resolve(directory)).catch(() => undefined);
      if (!resolved) {
        continue;
      }
      const relative = path.relative(realRoot, resolved);
      if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
        warn(directory, "Workspace path outside the repository was skipped.");
        continue;
      }
      if (ancestors.has(resolved)) {
        continue;
      }
      if (++directories > MAX_DIRECTORIES) {
        warn("package.json", "Workspace discovery incomplete: directory traversal limit reached.");
        return [...candidates];
      }
      const nextAncestors = new Set([...ancestors, resolved]);
      const depth = directory === "." ? 0 : directory.split("/").length;
      const descend = positive.some(
        (pattern) =>
          pattern.maxDepth > depth &&
          (pattern.root === "." ||
            directory === pattern.root ||
            directory.startsWith(`${pattern.root}/`) ||
            pattern.root.startsWith(`${directory}/`)),
      );
      const entries = await context.readDirectoryEntries(context.resolve(directory));
      for (const entry of entries) {
        const file = path.posix.join(directory, entry.name);
        if (entry.name === "package.json" && (entry.isFile() || entry.isSymbolicLink())) {
          if (
            file !== "package.json" &&
            positive.some((pattern) => workspacePatternMatches(pattern, directory))
          ) {
            candidates.add(file);
          }
          continue;
        }
        if (
          !descend ||
          alwaysIgnoredDirectories.has(entry.name) ||
          (root === "." && broadIgnoredDirectories.has(entry.name))
        ) {
          continue;
        }
        if (
          entry.isDirectory() ||
          (entry.isSymbolicLink() &&
            (await stat(context.resolve(file)).then(
              (value) => value.isDirectory(),
              () => false,
            )))
        ) {
          stack.push({ directory: file, ancestors: nextAncestors });
        }
      }
    }
  }
  return [...candidates];
}
