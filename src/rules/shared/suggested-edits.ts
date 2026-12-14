import type { Node } from "../../yaml/index.ts";
import type { SuggestedEdit } from "../../types.ts";
import { getNodeOrigin } from "../../node-origin.ts";

interface PathSource {
  relativePath: string;
  source?: string;
}

/** File to edit: the node's origin for expanded composite actions, else the document. */
export function editPath(source: PathSource, node: object | undefined): string {
  return getNodeOrigin(node)?.path ?? source.relativePath;
}

/** Source text that the node's offsets refer to, matching `editPath`. */
export function editText(source: PathSource, node: object | undefined): string | undefined {
  return getNodeOrigin(node)?.text ?? source.source;
}

export function lineIndent(text: string, offset: number): string {
  const lineStart = text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart, offset + 1))?.[0] ?? "";
}

export function insertAfterLine(
  text: string,
  offset: number,
  indent: string,
  content: string,
  path: string,
): SuggestedEdit | undefined {
  const newline = text.indexOf("\n", offset);
  if (newline === -1) {
    return undefined;
  }
  const eol = newline > 0 && text[newline - 1] === "\r" ? "\r\n" : "\n";
  return {
    path,
    start: newline + 1,
    end: newline + 1,
    replacement: `${indent}${content}${eol}`,
  };
}

export function nodeRange(node: Node | undefined): { start: number; end: number } | undefined {
  const range = node?.range;
  if (!Array.isArray(range)) {
    return undefined;
  }
  const [start, end] = range;
  return typeof start === "number" && typeof end === "number" ? { start, end } : undefined;
}
