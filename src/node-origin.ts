import type { LineCounter } from "./yaml/index.ts";

interface NodeOrigin {
  readonly path: string;
  readonly lineCounter: LineCounter;
  readonly text: string;
}

const origins = new WeakMap<object, NodeOrigin>();

function setNodeOrigin(node: object, origin: NodeOrigin): void {
  origins.set(node, origin);
}

export function getNodeOrigin(
  node: object | undefined,
): { path: string; lineCounter: LineCounter; text: string } | undefined {
  return node ? origins.get(node) : undefined;
}

/** Record the source file for every object in a parsed YAML tree. */
export function markNodeOrigins(
  value: unknown,
  origin: { path: string; lineCounter: LineCounter; text: string },
): void {
  const seen = new Set<object>();

  function visit(current: unknown): void {
    if (!current || typeof current !== "object" || seen.has(current)) {
      return;
    }
    seen.add(current);
    setNodeOrigin(current, origin);
    if (Array.isArray(current)) {
      for (const item of current) {
        visit(item);
      }
      return;
    }
    for (const child of Object.values(current as Record<string, unknown>)) {
      visit(child);
    }
  }

  visit(value);
}
