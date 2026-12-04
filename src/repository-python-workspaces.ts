import { realpath } from "node:fs/promises";
import path from "node:path";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import { readPythonProjectMetadata } from "./python-project-metadata.ts";
import { workspaceManifestFiles } from "./repository-workspace-files.ts";
import { workspacePatterns, type WorkspacePattern } from "./repository-workspace-patterns.ts";
import type { AnalysisWarning } from "./types.ts";

/** Root + explicitly declared uv workspace members, not arbitrary nested configs. */
export async function discoverPythonProjectDirectories(
  context: RepositoryScanContext,
  warnings: AnalysisWarning[],
): Promise<readonly string[]> {
  const warn = (source: string, message: string) =>
    warnings.push({ kind: "scan-warning", source, message });
  const result = ["."];
  const file = context.resolve("pyproject.toml");
  if (!(await context.pathExists(file))) {
    return result;
  }
  const text = await context.readTextFileOrWarn(file);
  const config = text === undefined ? undefined : readPythonProjectMetadata(text);
  if (!config) {
    warn(
      "pyproject.toml",
      "Python workspace discovery incomplete: unsupported, invalid or oversized static metadata; only root retained.",
    );
    return result;
  }
  if (!config.managed) {
    if (config.members.length) {
      warn("pyproject.toml", "Python workspace discovery skipped: tool.uv.managed is false.");
    }
    return result;
  }
  const positive: WorkspacePattern[] = [];
  const negative: WorkspacePattern[] = [];
  for (const [patterns, target, excluded] of [
    [config.members, positive, false],
    [config.exclude, negative, true],
  ] as const) {
    for (const pattern of patterns) {
      const compiled = /[\r\n\t\0]/.test(pattern) ? undefined : workspacePatterns(pattern, false);
      if (!compiled || positive.length + negative.length + compiled.length > 512) {
        warn(
          "pyproject.toml",
          "Python workspace discovery incomplete: unsupported workspace pattern or expansion limit.",
        );
        if (excluded) {
          return result;
        }
        continue;
      }
      target.push(...compiled);
    }
  }
  if (!positive.length) {
    return result;
  }
  const files = await workspaceManifestFiles(context, positive, negative, warn, {
    manifestName: "pyproject.toml",
    ignoredDirectories: new Set([".venv", "venv", ".tox", ".nox", "__pycache__"]),
  });
  if (files.length > 2048) {
    warn(
      "pyproject.toml",
      "Python workspace discovery incomplete: more than 2048 members; only root retained.",
    );
    return result;
  }
  const root = await realpath(context.repoRoot);
  for (const filename of files.sort()) {
    const resolved = await realpath(context.resolve(filename)).catch(() => undefined);
    if (!resolved) {
      continue;
    }
    const relative = path.relative(root, resolved);
    if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
      warn(filename, "Python workspace manifest outside the repository was skipped.");
      continue;
    }
    const memberText = await context.readTextFileOrWarn(context.resolve(filename));
    const member = memberText === undefined ? undefined : readPythonProjectMetadata(memberText);
    if (!member?.projectName || !member.managed) {
      warn(
        filename,
        "Python workspace member skipped: missing static project name, unmanaged, invalid or unsupported metadata.",
      );
      continue;
    }
    result.push(path.posix.dirname(filename));
  }
  return result;
}
