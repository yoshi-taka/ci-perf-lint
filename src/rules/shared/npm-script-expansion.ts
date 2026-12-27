import { shellCommandSegments } from "./command-patterns.ts";

const scriptInvocationMatcher =
  /^(npm\s+(?:run|run-script)|bun|pnpm|yarn|node\s+--run)\s+(?:(run|exec)\s+)?([A-Za-z0-9:_./-]+)(.*)$/i;

/** Package-manager subcommands that never mean "run the script with this name". */
const packageManagerBuiltins: Readonly<Record<string, ReadonlySet<string>>> = {
  bun: new Set([
    "test",
    "build",
    "install",
    "add",
    "remove",
    "update",
    "link",
    "unlink",
    "x",
    "exec",
    "run",
    "create",
    "init",
    "repl",
    "upgrade",
    "publish",
    "pm",
    "audit",
    "outdated",
    "why",
    "patch",
  ]),
  pnpm: new Set([
    "install",
    "i",
    "add",
    "remove",
    "rm",
    "update",
    "up",
    "link",
    "unlink",
    "exec",
    "dlx",
    "create",
    "init",
    "publish",
    "pack",
    "audit",
    "why",
    "outdated",
    "list",
    "ls",
    "prune",
    "import",
    "patch",
    "rebuild",
    "root",
    "bin",
    "env",
    "server",
    "store",
    "setup",
    "deploy",
  ]),
  yarn: new Set([
    "install",
    "add",
    "remove",
    "up",
    "upgrade",
    "dlx",
    "exec",
    "create",
    "init",
    "publish",
    "pack",
    "audit",
    "why",
    "outdated",
    "list",
    "info",
    "cache",
    "config",
    "global",
    "link",
    "unlink",
    "node",
    "patch",
    "plugin",
    "rebuild",
    "set",
    "workspaces",
  ]),
};

const DEFAULT_MAX_DEPTH = 4;

/** Subcommands that name package-manager operations, not package scripts. */
export function isPackageManagerBuiltin(manager: string, name: string): boolean {
  return packageManagerBuiltins[manager]?.has(name) ?? false;
}

/** package.json `scripts` as a name -> command map. */
export function packageScriptMap(packageJson: unknown): ReadonlyMap<string, string> {
  const scripts =
    packageJson && typeof packageJson === "object" && !Array.isArray(packageJson)
      ? (packageJson as Record<string, unknown>).scripts
      : undefined;
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) {
    return new Map();
  }

  const result = new Map<string, string>();
  for (const [name, command] of Object.entries(scripts)) {
    if (typeof command === "string") {
      result.set(name, command);
    }
  }
  return result;
}

/**
 * Split a run command into shell segments and replace package-script
 * invocations with the script bodies. Recursive delegates are expanded up to
 * maxDepth; unresolved scripts and shell control stay as plain segments.
 */
export function expandPackageScriptSegments(
  commandText: string,
  scripts: ReadonlyMap<string, string>,
  maxDepth = DEFAULT_MAX_DEPTH,
): string[] {
  const expanded: string[] = [];

  const visit = (text: string, depth: number): void => {
    for (const segment of shellCommandSegments(text)) {
      const match = scriptInvocationMatcher.exec(segment);
      const manager = match?.[1]?.toLowerCase();
      const mode = match?.[2]?.toLowerCase();
      const scriptName = match?.[3];
      const scriptCommand = scriptName ? scripts.get(scriptName) : undefined;
      const runsScript =
        match !== null &&
        mode !== "exec" &&
        (mode !== undefined ||
          manager === undefined ||
          !packageManagerBuiltins[manager]?.has(scriptName!));
      if (!runsScript || !scriptCommand || depth >= maxDepth) {
        expanded.push(segment);
        continue;
      }

      const passthrough = match[4]?.trim() ?? "";
      visit(passthrough ? `${scriptCommand} ${passthrough}` : scriptCommand, depth + 1);
    }
  };

  visit(commandText, 0);
  return expanded;
}
