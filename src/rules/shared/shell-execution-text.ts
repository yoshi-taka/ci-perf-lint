import { hasShellInputDocument } from "./command-patterns.ts";

const EXECUTION_TEXT_CACHE_LIMIT = 512;
const executionTextCache = new Map<string, readonly string[]>();

/** Extract substitutions as execution, not argument text. Never execute or expand shell code. */
export function shellExecutionTexts(text: string, depth = 0): string[] {
  if (depth > 0) {
    return computeShellExecutionTexts(text, depth);
  }
  const cached = executionTextCache.get(text);
  if (cached !== undefined) {
    return [...cached];
  }
  const result = computeShellExecutionTexts(text, depth);
  if (executionTextCache.size >= EXECUTION_TEXT_CACHE_LIMIT) {
    const oldest = executionTextCache.keys().next().value;
    if (oldest !== undefined) {
      executionTextCache.delete(oldest);
    }
  }
  executionTextCache.set(text, result.slice());
  return result;
}

const displayCommands = new Set([
  "echo",
  "printf",
  "/bin/echo",
  "/usr/bin/echo",
  "/bin/printf",
  "/usr/bin/printf",
]);

function displayCommandWord(segment: string): boolean {
  let text = segment.trimStart();
  for (;;) {
    const control = /^(?:if|then|else|elif|do|while|until|!|\{|\()\s+/.exec(text);
    if (!control) {
      break;
    }
    text = text.slice(control[0].length).trimStart();
  }
  let assignment: RegExpExecArray | null;
  while ((assignment = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+/.exec(text))) {
    text = text.slice(assignment[0].length).trimStart();
  }
  const word = /^[^\s;&|()<>]+/.exec(text)?.[0];
  if (word === "command" || word === "builtin") {
    return displayCommands.has(/^\s*\S+\s+([^\s;&|()<>]+)/.exec(text)?.[1] ?? "");
  }
  return displayCommands.has(word ?? "");
}

/**
 * Drop echo/printf invocations while keeping the commands around them. The
 * scan respects quotes, so a newline inside `echo "..."` does not split the
 * invocation into separate commands.
 */
export function stripDisplayCommands(text: string): string {
  let result = "";
  let segment = "";
  let quote = "";
  const flush = (separator: string): void => {
    if (!displayCommandWord(segment)) {
      result += segment;
    }
    result += separator;
    segment = "";
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "\\" && quote !== "'") {
      segment += char + (text[i + 1] ?? "");
      i++;
      continue;
    }
    if (quote) {
      segment += char;
      if (char === quote) {
        quote = "";
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      segment += char;
      continue;
    }
    if (char === "\n" || char === ";") {
      flush(char);
      continue;
    }
    if (char === "&" || char === "|") {
      const doubled = text[i + 1] === char;
      flush(doubled ? char + char : char);
      if (doubled) {
        i++;
      }
      continue;
    }
    segment += char;
  }
  if (!displayCommandWord(segment)) {
    result += segment;
  }
  return result;
}

function computeShellExecutionTexts(text: string, depth: number): string[] {
  if (depth >= 16 || hasShellInputDocument(text)) {
    return [];
  }
  const nested: string[] = [];
  let outer = "";
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "\\" && quote !== "'") {
      outer += char + (text[++i] ?? "");
      continue;
    }
    if (char === "#" && !quote && (i === 0 || /[\s;|&()]/.test(text[i - 1]!))) {
      const end = text.indexOf("\n", i);
      if (end < 0) {
        break;
      }
      outer += "\n";
      i = end;
      continue;
    }
    const substitution = quote !== "'" && char === "$" && text[i + 1] === "(";
    const backtick = quote !== "'" && char === "`";
    if (substitution || backtick) {
      // Arithmetic expansion is not a command invocation.
      if (substitution && text[i + 2] === "(") {
        return [];
      }
      const start = i + (substitution ? 2 : 1);
      let nesting = 1;
      let innerQuote = "";
      let end = start;
      for (; end < text.length; end++) {
        const next = text[end]!;
        if (next === "\\" && innerQuote !== "'") {
          end++;
          continue;
        }
        if (backtick) {
          if (next === "`") {
            break;
          }
          continue;
        }
        if (innerQuote) {
          if (next === innerQuote) {
            innerQuote = "";
          }
        } else if (next === "'" || next === '"' || next === "`") {
          innerQuote = next;
        } else if (next === "(") {
          nesting++;
        } else if (next === ")" && --nesting === 0) {
          break;
        }
      }
      if (end >= text.length) {
        return [];
      }
      const extracted = shellExecutionTexts(text.slice(start, end), depth + 1);
      if (extracted.length === 0) {
        return [];
      }
      nested.push(...extracted);
      outer += "__shell_substitution__";
      i = end;
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = "";
      }
    } else if (char === "'" || char === '"') {
      quote = char;
    }
    outer += char;
  }
  return quote ? [] : [outer, ...nested];
}
