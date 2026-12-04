import { toolInvocations, invocationOptions } from "./tool-command-evidence.ts";
import { declaredShellEnvironmentValues } from "./shell-environment-evidence.ts";
import { shellCommands } from "./command-patterns.ts";

const ESLINT_CONCURRENCY_MAJOR = 9;
const ESLINT_CONCURRENCY_MINOR = 34;

export function eslintVersionSupportsConcurrency(major?: number, minor?: number): boolean {
  if (major === undefined) {
    return false;
  }
  if (major !== ESLINT_CONCURRENCY_MAJOR) {
    return major > ESLINT_CONCURRENCY_MAJOR;
  }
  return (minor ?? 0) >= ESLINT_CONCURRENCY_MINOR;
}

export function textSelectsLegacyEslintConfig(text: string): boolean {
  return (
    declaredShellEnvironmentValues(text).ESLINT_USE_FLAT_CONFIG === "false" ||
    shellCommands(text).some(
      (words) =>
        ["cross-env", "cross-env-shell"].includes(words[0] ?? "") &&
        words.includes("ESLINT_USE_FLAT_CONFIG=false"),
    )
  );
}

export function textRunsEslintWithoutConcurrency(text: string): boolean {
  if (textSelectsLegacyEslintConfig(text)) {
    return false;
  }
  return toolInvocations(text).some((words) => {
    if (!/^eslint(?:@[^/]+)?$/.test(words[0] ?? "")) {
      return false;
    }
    const flags = invocationOptions(words, [
      "--format",
      "-f",
      "--output-file",
      "--parser",
      "--parser-options",
      "--rule",
      "--plugin",
      "--ext",
      "--ignore-pattern",
      "--env",
      "--global",
      "--cache-location",
      "--concurrency",
      "--print-config",
    ]);
    return !flags.some(({ name }) =>
      [
        "--version",
        "-v",
        "--help",
        "-h",
        "--init",
        "--print-config",
        "--env-info",
        "--mcp",
        "--concurrency",
      ].includes(name),
    );
  });
}
