import { sourceGlob } from "./repository-diagnostics/source-config.ts";

const MAX_EXPANSIONS = 512;

/** Bounded brace alternatives; unsupported glob operators remain explicit. */
function expandBraces(pattern: string): string[] | undefined {
  let pending = [pattern];
  const result: string[] = [];
  while (pending.length) {
    const value = pending.pop()!;
    const open = value.indexOf("{");
    if (open < 0) {
      if (value.includes("}")) {
        return undefined;
      }
      result.push(value);
      continue;
    }
    let depth = 0;
    let start = open + 1;
    let close = -1;
    const alternatives: string[] = [];
    for (let index = open + 1; index < value.length; index++) {
      if (value[index] === "{") {
        depth++;
      }
      if (value[index] === "}") {
        if (depth === 0) {
          alternatives.push(value.slice(start, index));
          close = index;
          break;
        }
        depth--;
      }
      if (value[index] === "," && depth === 0) {
        alternatives.push(value.slice(start, index));
        start = index + 1;
      }
    }
    if (close < 0 || alternatives.length < 2 || alternatives.some((part) => !part)) {
      return undefined;
    }
    pending.push(
      ...alternatives.map((part) => value.slice(0, open) + part + value.slice(close + 1)),
    );
    if (pending.length + result.length > MAX_EXPANSIONS) {
      return undefined;
    }
  }
  return result;
}

export interface WorkspacePattern {
  regex: RegExp;
  /** Static path before the first wildcard, for bounded targeted enumeration. */
  root: string;
  maxDepth: number;
  /** A trailing `**` also selects the directory itself, not only its children. */
  matchesDirectoryItself: boolean;
}

export function workspacePatterns(
  pattern: string,
  negative: boolean,
): WorkspacePattern[] | undefined {
  let normalized = pattern;
  // Directory-only exclusions used in pnpm declarations apply at any depth.
  if (negative && /^\/[^/]+\/$/.test(normalized)) {
    normalized = `**${normalized}**`;
  }
  if (
    !normalized ||
    normalized.length > 4096 ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.includes("!")
  ) {
    return undefined;
  }
  const expanded = expandBraces(normalized);
  if (!expanded) {
    return undefined;
  }
  const result: WorkspacePattern[] = [];
  for (const value of expanded) {
    if (value.startsWith("/") || /^[A-Za-z]:/.test(value) || !sourceGlob(value)) {
      return undefined;
    }
    const parts = value.replace(/^\.\//, "").replace(/\/$/, "").split("/");
    const regex = new RegExp(
      `^${parts
        .map((part, index) => {
          if (part === "**") {
            return index === parts.length - 1 ? "(?:(?!\\.)[^/]+(?:/|$))*" : "(?:(?!\\.)[^/]+/)*";
          }
          return (
            (part.startsWith(".") ? "" : "(?!\\.)") +
            part.replace(/[.+^$()|]/g, "\\$&").replace(/\*/g, "[^/]*") +
            (index === parts.length - 1 ? "" : "/")
          );
        })
        .join("")}$`,
    );
    const wildcard = parts.findIndex((part) => part.includes("*"));
    result.push({
      regex,
      root: parts.slice(0, wildcard < 0 ? parts.length : wildcard).join("/") || ".",
      maxDepth: parts.includes("**") ? Infinity : parts.length,
      matchesDirectoryItself: parts[parts.length - 1] === "**",
    });
  }
  return result;
}

export function workspacePatternMatches(pattern: WorkspacePattern, directory: string): boolean {
  // **/test/** also excludes test/package.json, not just packages below test/.
  // Only a trailing ** may stand for the directory itself; a trailing * must
  // not consume the synthetic empty segment (`packages/*` is not `packages`).
  return (
    pattern.regex.test(directory) ||
    (pattern.matchesDirectoryItself && pattern.regex.test(`${directory}/`))
  );
}
