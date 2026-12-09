import type { WorkflowDocument } from "../../workflow.ts";

/**
 * Guaranteed syntactic push-branch overlap between a caller and a callee.
 *
 * Returns the lexicographically minimum concrete witness branch when a
 * guaranteed overlap exists, or `"*"` when both sides are unrestricted.
 * Only these v1 shapes are understood:
 * - bare `push` (scalar/array `on`, or an empty `push:` config), and
 * - `push.branches` listing explicit literal branch names.
 *
 * Everything else — paths/paths-ignore, branches-ignore, tags/tags-ignore,
 * globs, negations, expressions, unknown keys, malformed values, or
 * disjoint literal branch sets — returns `undefined`.
 */
export function findReusableWorkflowPushOverlap(
  caller: WorkflowDocument,
  callee: WorkflowDocument,
): string | undefined {
  const callerBranches = classifyPushBranches(caller);
  const calleeBranches = classifyPushBranches(callee);
  if (!callerBranches || !calleeBranches) {
    return undefined;
  }
  if (callerBranches.kind === "unrestricted") {
    if (calleeBranches.kind === "unrestricted") {
      return ANY_BRANCH_WITNESS;
    }
    return minimumBranch(calleeBranches.branches);
  }
  if (calleeBranches.kind === "unrestricted") {
    return minimumBranch(callerBranches.branches);
  }
  const calleeSet = new Set(calleeBranches.branches);
  return minimumBranch(callerBranches.branches.filter((branch) => calleeSet.has(branch)));
}

const ANY_BRANCH_WITNESS = "*";

function minimumBranch(branches: readonly string[]): string | undefined {
  return [...branches].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))[0];
}

type PushBranches =
  | { readonly kind: "unrestricted" }
  | { readonly kind: "branches"; readonly branches: readonly string[] };

const literalBranchPattern = /^[A-Za-z0-9_][A-Za-z0-9._/-]*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLiteralBranch(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value !== value.trim() ||
    !literalBranchPattern.test(value) ||
    value.includes("..") ||
    value.includes("@{")
  ) {
    return false;
  }
  // Conservative git-ref shape: no empty segment, no segment starting with
  // `.`/`-`, and no `.lock` segment (e.g. `a/foo.lock/b` is not a branch).
  return value
    .split("/")
    .every(
      (segment) =>
        segment.length > 0 &&
        !segment.startsWith(".") &&
        !segment.startsWith("-") &&
        !segment.endsWith(".lock") &&
        !segment.endsWith("."),
    );
}

function classifyPushBranches(workflow: WorkflowDocument): PushBranches | undefined {
  const on: unknown = workflow.on;
  if (typeof on === "string") {
    return on.trim() === "push" ? { kind: "unrestricted" } : undefined;
  }
  if (Array.isArray(on)) {
    if (on.some((event) => typeof event !== "string")) {
      return undefined;
    }
    return on.includes("push") ? { kind: "unrestricted" } : undefined;
  }
  if (!isRecord(on) || !Object.prototype.hasOwnProperty.call(on, "push")) {
    return undefined;
  }
  const config: unknown = on.push;
  if (config === null || config === undefined) {
    return { kind: "unrestricted" };
  }
  if (!isRecord(config)) {
    return undefined;
  }
  const keys = Object.keys(config);
  if (keys.length === 0) {
    return { kind: "unrestricted" };
  }
  // Any key besides a literal `branches` list (paths, tags, *-ignore,
  // unknown keys) makes the branch set non-guaranteed for v1.
  if (keys.some((key) => key !== "branches")) {
    return undefined;
  }
  const branches: unknown = config.branches;
  if (!Array.isArray(branches) || branches.length === 0 || !branches.every(isLiteralBranch)) {
    return undefined;
  }
  return { kind: "branches", branches: [...new Set(branches)] };
}
