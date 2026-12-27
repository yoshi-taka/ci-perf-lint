import path from "node:path";
import { shellCommands } from "./command-patterns.ts";
import { shellInvocations } from "./shell-invocations.ts";

interface ScopedShellInvocation {
  readonly words: string[];
  /** Directory relative to the step working directory; undefined when unknown. */
  readonly workingDirectory: string | undefined;
}

interface ShellState {
  cwd: string | undefined;
  previous: string | undefined;
  directories: (string | undefined)[];
}

interface ShellScope {
  readonly kind: "subshell" | "if" | "loop" | "case";
  readonly state: ShellState;
}

function cloneState(state: ShellState): ShellState {
  return {
    cwd: state.cwd,
    previous: state.previous,
    directories: [...state.directories],
  };
}

function normalizeRelative(value: string): string {
  const normalized = path.posix.normalize(value);
  return normalized === "." ? "" : normalized.replace(/\/+$/, "");
}

function staticDirectoryTarget(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  const target = raw.trim();
  if (
    !target ||
    target.startsWith("/") ||
    target.startsWith("~") ||
    target.includes("$") ||
    target.includes("`") ||
    /[*?[\]{}]/.test(target)
  ) {
    return undefined;
  }
  return target;
}

function resolveDirectoryTarget(
  current: string | undefined,
  target: string | undefined,
): string | undefined {
  const staticTarget = staticDirectoryTarget(target);
  if (current === undefined || staticTarget === undefined) {
    return undefined;
  }
  return normalizeRelative(path.posix.join(current || ".", staticTarget));
}

function directoryTarget(args: readonly string[]): string | undefined {
  let index = 0;
  while (index < args.length) {
    const word = args[index]!;
    if (word === "--") {
      return args[index + 1];
    }
    if (word.startsWith("-") && word !== "-") {
      index++;
      continue;
    }
    return word;
  }
  return undefined;
}

function applyDirectoryCommand(words: readonly string[], state: ShellState): void {
  const [tool, ...args] = words;
  if (tool === "cd") {
    const target = directoryTarget(args);
    const previous = state.cwd;
    if (target === "-") {
      if (state.cwd !== undefined && state.previous !== undefined) {
        state.cwd = state.previous;
        state.previous = previous;
      } else {
        state.cwd = undefined;
        state.previous = previous;
      }
      return;
    }
    state.previous = previous;
    state.cwd = target === undefined ? undefined : resolveDirectoryTarget(previous, target);
    return;
  }
  if (tool === "pushd") {
    const target = directoryTarget(args);
    if (target === undefined) {
      return;
    }
    const previous = state.cwd;
    state.directories.push(previous);
    state.previous = previous;
    state.cwd =
      target === "-" ? state.directories.at(-1) : resolveDirectoryTarget(previous, target);
    return;
  }
  if (tool === "popd") {
    if (args.some((arg) => /^[+-]\d+$/.test(arg)) || state.directories.length === 0) {
      return;
    }
    const previous = state.cwd;
    state.previous = previous;
    state.cwd = state.directories.pop();
  }
}

function controlWord(words: readonly string[]): string | undefined {
  for (const word of words) {
    if (word === "!" || word === "{") {
      continue;
    }
    return word;
  }
  return undefined;
}

/**
 * Shell command invocations paired with the working directory in effect at
 * each command. Subshells, `if`/`fi` and loops restore their entry directory;
 * `pushd`/`popd` update the directory stack.
 */
export function shellInvocationsWithWorkingDirectory(
  text: string,
  initialDirectory = "",
): ScopedShellInvocation[] {
  const initial = staticDirectoryTarget(initialDirectory);
  let state: ShellState = {
    cwd: initial ?? (initialDirectory ? undefined : ""),
    previous: undefined,
    directories: [],
  };
  const scopes: ShellScope[] = [];
  const result: ScopedShellInvocation[] = [];
  let buffer = "";
  let quote = "";

  const processChunk = (chunk: string): void => {
    const rawWords = shellCommands(chunk)[0] ?? [];
    const control = controlWord(rawWords);
    if (control === "if") {
      scopes.push({ kind: "if", state: cloneState(state) });
    } else if (control === "case") {
      scopes.push({ kind: "case", state: cloneState(state) });
    } else if (control === "for" || control === "while" || control === "until") {
      scopes.push({ kind: "loop", state: cloneState(state) });
    } else if (control === "elif" || control === "else") {
      const scope = scopes.at(-1);
      if (scope?.kind === "if") {
        state = cloneState(scope.state);
      }
    } else if (control === "fi") {
      const scope = scopes.at(-1);
      if (scope?.kind === "if") {
        state = cloneState(scope.state);
        scopes.pop();
      }
      return;
    } else if (control === "done") {
      const scope = scopes.at(-1);
      if (scope?.kind === "loop") {
        state = cloneState(scope.state);
        scopes.pop();
      }
      return;
    } else if (control === "esac") {
      const scope = scopes.at(-1);
      if (scope?.kind === "case") {
        state = cloneState(scope.state);
        scopes.pop();
      }
      return;
    }

    for (const words of shellInvocations(chunk, false)) {
      if (words.length === 0) {
        continue;
      }
      result.push({ words, workingDirectory: state.cwd });
      applyDirectoryCommand(words, state);
    }
  };

  const flush = (): void => {
    const chunk = buffer.trim();
    buffer = "";
    if (chunk) {
      processChunk(chunk);
    }
  };

  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "\\" && quote !== "'") {
      const next = text[++index];
      if (next === undefined) {
        buffer += char;
      } else if (next !== "\n") {
        buffer += char + next;
      }
      continue;
    }
    if (quote) {
      buffer += char;
      if (char === quote) {
        quote = "";
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      buffer += char;
      continue;
    }
    if (char === "#" && (buffer === "" || /\s$/.test(buffer))) {
      while (index + 1 < text.length && text[index + 1] !== "\n") {
        index++;
      }
      continue;
    }
    if (char === "\n" || char === ";" || char === "&" || char === "|") {
      flush();
      continue;
    }
    if (char === "(") {
      flush();
      scopes.push({ kind: "subshell", state: cloneState(state) });
      continue;
    }
    if (char === ")") {
      flush();
      const scope = scopes.at(-1);
      if (scope?.kind === "subshell") {
        state = cloneState(scope.state);
        scopes.pop();
      }
      continue;
    }
    buffer += char;
  }
  flush();
  return result;
}
