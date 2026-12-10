import path from "node:path";
import type { RepositoryScanContext } from "./repository-scan-context.ts";
import type { RepositorySignals } from "./repository-signals/types.ts";

export const npmEnvMatcher =
  /\b(?:npm_(?:package|lifecycle|config)_[A-Za-z0-9_]*|NPM_CONFIG_[A-Za-z0-9_]+|NODE_AUTH_TOKEN)\b/i;
const npmrcRelevantSettingMatcher =
  /^(?:node-options|registry|script-shell|ignore-scripts|\/\/|@[^:]+:registry)=/;

export function hasScriptLifecycleHooks(scripts: unknown, script: string): boolean {
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) {
    return false;
  }
  const entries = scripts as Record<string, unknown>;
  return (
    typeof entries[`pre${script}`] === "string" || typeof entries[`post${script}`] === "string"
  );
}

export function collectNpmrcRelevantSettings(content: string): string[] {
  const settings = new Set<string>();
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#") && npmrcRelevantSettingMatcher.test(trimmed)) {
      const key = trimmed.split("=")[0];
      if (key) {
        settings.add(key);
      }
    }
  }
  return [...settings].sort((left, right) => left.localeCompare(right));
}

export function collectScriptLifecycleHooks(
  packageJson: Record<string, unknown> | undefined,
): string[] {
  const scripts = packageJson?.scripts;
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) {
    return [];
  }
  const scriptNames = new Set(Object.keys(scripts));
  return [...scriptNames]
    .filter((scriptName) => {
      const match = scriptName.match(/^(pre|post)(.+)$/);
      return Boolean(match?.[2] && scriptNames.has(match[2]));
    })
    .sort((left, right) => left.localeCompare(right));
}

export function collectPackageScriptEnvReferences(
  packageJson: Record<string, unknown> | undefined,
): string[] {
  const scripts = packageJson?.scripts;
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) {
    return [];
  }
  return Object.entries(scripts)
    .filter(([, command]) => typeof command === "string" && npmEnvMatcher.test(command))
    .map(([scriptName]) => scriptName)
    .sort((left, right) => left.localeCompare(right));
}

/** Visible package/ancestor evidence, not npm's effective config resolution.
 * Never combine another package's scripts or a sibling's .npmrc.
 * User/global config, environment overrides and workflow cwd are not resolved.
 */
export async function collectPackageNpmCompatibility(
  context: RepositoryScanContext,
  manifestPath: string,
  packageJson: Record<string, unknown>,
): Promise<
  Pick<
    RepositorySignals["npm"],
    "npmrcFiles" | "npmrcRelevantSettings" | "lifecycleHookScripts" | "packageScriptEnvReferences"
  >
> {
  const directories: string[] = [];
  let directory = path.posix.dirname(manifestPath);
  for (;;) {
    directories.unshift(directory);
    if (directory === ".") {
      break;
    }
    directory = path.posix.dirname(directory);
  }
  const npmrcFiles: string[] = [];
  const settings = new Set<string>();
  for (const ancestor of directories) {
    const file = path.posix.join(ancestor, ".npmrc");
    const absolute = context.resolve(file);
    if (!(await context.pathExists(absolute))) {
      continue;
    }
    npmrcFiles.push(file);
    const content = await context.readTextFileOrWarn(absolute);
    if (content !== undefined) {
      for (const setting of collectNpmrcRelevantSettings(content)) {
        settings.add(setting);
      }
    }
  }
  return {
    npmrcFiles,
    npmrcRelevantSettings: [...settings].sort(),
    lifecycleHookScripts: collectScriptLifecycleHooks(packageJson),
    packageScriptEnvReferences: collectPackageScriptEnvReferences(packageJson),
  };
}
