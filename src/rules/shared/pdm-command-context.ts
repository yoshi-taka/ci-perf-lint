import path from "node:path";
import {
  hasShellInputDocument,
  shellCommandSegments,
  staticShellWords,
} from "./command-patterns.ts";
import { shellExecutionTexts } from "./shell-execution-text.ts";

export interface PdmCommandContext {
  action: string;
  args: string[];
  environment: Record<string, unknown>;
}

/** Supported PDM boolean spellings; other/dynamic values stay unknown. */
export function pdmBoolean(value: unknown): boolean | "unknown" {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value !== "string" || /[$`]/.test(value)) {
    return "unknown";
  }
  if (["false", "no", "0", ""].includes(value.toLowerCase())) {
    return false;
  }
  if (["true", "yes", "1"].includes(value.toLowerCase())) {
    return true;
  }
  return "unknown";
}

/** Simple POSIX commands only. Exports last within this step, not across steps. */
export function pdmStepCommands(
  text: string,
  environment: Record<string, unknown>,
): PdmCommandContext[] | undefined {
  const sources = shellExecutionTexts(text);
  if (!sources.length) {
    return undefined;
  }
  // Substitutions inherit the step env, not a temporary assignment on echo.
  // Do not flatten any mutation across subshell boundaries.
  if (sources.length > 1 && /\bPDM_|\buse_uv\b|\bexport\b/.test(text)) {
    return undefined;
  }
  const commands = sources.map((source) => parsePdmExecutionText(source, environment));
  return commands.some((entry) => entry === undefined)
    ? undefined
    : commands.flatMap((entry) => entry ?? []);
}

function parsePdmExecutionText(
  text: string,
  environment: Record<string, unknown>,
): PdmCommandContext[] | undefined {
  if (hasShellInputDocument(text) || /[|()]/.test(text)) {
    return undefined;
  }
  const exported = { ...environment };
  const result: PdmCommandContext[] = [];
  for (const segment of shellCommandSegments(text)) {
    const words = staticShellWords(segment);
    if (!words) {
      return undefined;
    }
    if (!words.length) {
      continue;
    }
    if (
      [
        "cd",
        "pushd",
        "popd",
        "source",
        ".",
        "eval",
        "unset",
        "if",
        "then",
        "else",
        "elif",
        "fi",
        "for",
        "while",
        "until",
        "case",
        "function",
        "exit",
        "return",
        "false",
        "!",
        "{",
        "}",
      ].includes(words[0]!)
    ) {
      return undefined;
    }
    if (words[0] === "export") {
      for (const assignment of words.slice(1)) {
        const match = /^([A-Za-z_]\w*)=(.*)$/.exec(assignment);
        if (!match) {
          return undefined;
        }
        exported[match[1]!] = match[2]!;
      }
      continue;
    }
    const env = { ...exported };
    let index = words[0] === "env" ? 1 : 0;
    while (/^[A-Za-z_]\w*=/.test(words[index] ?? "")) {
      const assignment = words[index++]!;
      const equals = assignment.indexOf("=");
      env[assignment.slice(0, equals)] = assignment.slice(equals + 1);
    }
    if (index === words.length) {
      if (words.some((word) => /^PDM_/.test(word))) {
        return undefined;
      }
      continue;
    }
    if (["command", "exec", "time"].includes(words[index] ?? "")) {
      index++;
    }
    if (words[index] === "uv" && words[index + 1] === "run") {
      index += 2;
    } else if (words[index] === "uvx") {
      index++;
    }
    let executable = path.posix.basename(words[index++] ?? "");
    if (/^python(?:3(?:\.\d+)*)?$/.test(executable)) {
      while (/^-(?:I|u|s|S|E|B)$/.test(words[index] ?? "")) {
        index++;
      }
      if (words[index++] !== "-m") {
        continue;
      }
      executable = words[index++] ?? "";
    }
    if (executable !== "pdm") {
      continue;
    }
    while (/^(?:-v+|-q|--verbose|--quiet)$/.test(words[index] ?? "")) {
      index++;
    }
    const action = words[index++] ?? "";
    const args = words.slice(index);
    if (
      action.startsWith("-") ||
      args.some((arg) => /^(?:--(?:project|config|global)(?:=|$)|-[pcg]$)/.test(arg))
    ) {
      return undefined;
    }
    result.push({ action, args, environment: env });
  }
  return result;
}
