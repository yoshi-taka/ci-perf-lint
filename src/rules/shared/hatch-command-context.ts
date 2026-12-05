import path from "node:path";
import {
  hasShellInputDocument,
  shellCommandSegments,
  staticShellWords,
} from "./command-patterns.ts";
import { shellExecutionTexts } from "./shell-execution-text.ts";

interface HatchCommandContext {
  environment: Record<string, unknown>;
  selected: string;
}

/** Retain a literal prefix only; dynamic command arguments cannot select an env. */
function literalPrefix(segment: string): { words: string[]; complete: boolean } {
  const words: string[] = [];
  const token = /(?:'[^']*'|"[^"]*"|\\[^\r\n]|[^\s'"\\])+/y;
  let offset = 0;
  while (offset < segment.length) {
    if (/\s/.test(segment[offset]!)) {
      offset++;
      continue;
    }
    if (segment[offset] === "#") {
      break;
    }
    token.lastIndex = offset;
    const match = token.exec(segment);
    if (!match) {
      return { words, complete: false };
    }
    offset = token.lastIndex;
    const parsed = staticShellWords(match[0]);
    if (parsed?.length !== 1) {
      return { words, complete: false };
    }
    words.push(parsed[0]!);
  }
  return { words, complete: true };
}

function selectedEnvironment(
  words: string[],
  environment: Record<string, unknown>,
): string | undefined {
  let index = 0;
  while (
    /^(?:-v+|-q|--verbose|--quiet|--no-interactive|--color|--no-color)$/.test(words[index] ?? "")
  ) {
    index++;
  }
  let selected = Object.hasOwn(environment, "HATCH_ENV") ? environment.HATCH_ENV : "default";
  if (["-e", "--env"].includes(words[index] ?? "")) {
    selected = words[index + 1];
    index += 2;
  } else if (words[index]?.startsWith("--env=")) {
    selected = words[index++]!.slice("--env=".length);
  }
  const action = words[index++];
  if (action === "run") {
    const command = words[index];
    if (!command || command.startsWith("-") || command.startsWith("+") || command.endsWith(".py")) {
      return undefined;
    }
    if (command.includes(":")) {
      selected = command.slice(0, command.indexOf(":"));
    }
  } else if (action === "test") {
    if (words.slice(index).some((word) => ["-h", "--help", "-l", "--list"].includes(word))) {
      return undefined;
    }
    selected = "hatch-test";
  } else if (action === "env" && words[index++] === "create") {
    selected = words[index] ?? selected;
    if (words.length > index + 1) {
      return undefined;
    }
  } else if (action !== "shell" || words.length !== index) {
    return undefined;
  }
  return typeof selected === "string" && /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(selected)
    ? selected
    : undefined;
}

/** Bounded POSIX shell subset, with command-local env and step-local exports. */
export function hatchStepCommands(
  text: string,
  environment: Record<string, unknown>,
): HatchCommandContext[] | undefined {
  const sources = shellExecutionTexts(text);
  if (!sources.length || (sources.length > 1 && /\bHATCH_|\bexport\b/.test(text))) {
    return undefined;
  }
  const result: HatchCommandContext[] = [];
  for (const source of sources) {
    if (hasShellInputDocument(source) || /[|()<>]/.test(source)) {
      return undefined;
    }
    const exported = { ...environment };
    for (const segment of shellCommandSegments(source)) {
      const { words, complete } = literalPrefix(segment);
      if (!words.length) {
        continue;
      }
      if (
        /^(?:cd|pushd|popd|source|\.|eval|unset|if|then|else|elif|fi|for|while|until|case|function|exit|return|false|!|\{|\})$/.test(
          words[0]!,
        )
      ) {
        return undefined;
      }
      if (words[0] === "export") {
        if (!complete) {
          return undefined;
        }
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
        if (!complete || words.some((word) => /^HATCH_/.test(word))) {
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
      if (executable !== "hatch") {
        continue;
      }
      const args = words.slice(index);
      // Unknown suffixes are only safe after a literal hatch run command.
      if (!complete && !args.includes("run")) {
        continue;
      }
      const selected = selectedEnvironment(args, env);
      if (selected) {
        result.push({ selected, environment: env });
      }
    }
  }
  return result;
}
