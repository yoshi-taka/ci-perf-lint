import type { WorkflowStep } from "../../workflow.ts";
import type { DependencyFamily } from "./tools-text.ts";
import {
  getDependencyFamiliesUsedBySetupAction,
  getSetupActionKind,
} from "./workflow-setup-actions.ts";

export function usesNamespaceCacheAction(step: WorkflowStep): boolean {
  return /^namespacelabs\/nscloud-cache-action@/i.test(step.uses ?? "");
}

function isLiteralFalse(value: unknown): boolean {
  return value === false || value === "false";
}

/**
 * Only a literal disabled built-in cache counts. Expressions may resolve to a
 * disabled cache on Namespace runners, so they are left enabled here.
 */
export function setupBuiltInCacheDisabled(step: WorkflowStep): boolean {
  const action = getSetupActionKind(step);
  if (!action) {
    return false;
  }
  const withValues = step.with ?? {};
  const inputs = {
    node: ["package-manager-cache", "cache"],
    python: ["cache"],
    go: ["cache"],
    java: ["cache"],
    ruby: ["bundler-cache"],
    dotnet: ["cache"],
    bun: [],
  }[action];
  const values = inputs.map((name) => withValues[name]);
  if (action === "node") {
    const packageCache = values[0];
    const legacyCache = values[1];
    if (isLiteralFalse(packageCache)) {
      return legacyCache === undefined || legacyCache === "";
    }
    return isLiteralFalse(legacyCache) || legacyCache === "";
  }
  if (action === "ruby") {
    return isLiteralFalse(values[0]);
  }
  return values.some((value) => isLiteralFalse(value) || value === "");
}

function asStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(/[\r\n,]/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.filter(
      (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
    );
  }
  return [];
}

function usesPnpmActionSetupWithCache(step: WorkflowStep): boolean {
  return (
    /^pnpm\/action-setup@/i.test(step.uses ?? "") &&
    (step.with?.cache !== undefined || step.with?.["cache-dependency-path"] !== undefined)
  );
}

/** Families that the built-in cache of this setup step would cover. */
export function builtInCacheFamilies(step: WorkflowStep): readonly DependencyFamily[] {
  const action = getSetupActionKind(step);
  if (action === "bun") {
    return [];
  }
  if (usesPnpmActionSetupWithCache(step)) {
    return ["pnpm"];
  }
  if (!action) {
    return [];
  }
  const families = getDependencyFamiliesUsedBySetupAction(action);
  const cache = step.with?.cache;
  if (typeof cache !== "string" || !families.includes(cache.toLowerCase() as DependencyFamily)) {
    return families;
  }
  return [cache.toLowerCase() as DependencyFamily];
}

const namespaceCacheNames: Partial<Record<DependencyFamily, readonly string[]>> = {
  npm: ["npm"],
  pnpm: ["pnpm"],
  yarn: ["yarn"],
  bun: ["bun"],
  pip: ["python", "poetry", "uv"],
  pipenv: ["python", "poetry", "uv"],
  poetry: ["poetry"],
  uv: ["uv"],
  go: ["go"],
  maven: ["maven"],
  gradle: ["gradle"],
  bundler: ["ruby"],
};

/** A Namespace cache preset that covers the same dependency family. */
export function namespaceCacheCoversFamily(step: WorkflowStep, family: DependencyFamily): boolean {
  const names = namespaceCacheNames[family];
  if (!names) {
    return false;
  }
  return asStrings(step.with?.cache).some((value) => names.includes(value.toLowerCase()));
}

function normalizePath(value: string): string {
  let path = value.trim().replace(/["']/g, "");
  if (path.startsWith("~/")) {
    path = `$HOME/${path.slice(2)}`;
  }
  if (
    path.startsWith("$HOME/") === false &&
    path.startsWith("/") === false &&
    path.includes("/") === false
  ) {
    return path.toLowerCase();
  }
  path = path.replace(/\/+$/, "").toLowerCase();
  return path;
}

function pathOverlaps(a: string, b: string): boolean {
  const left = normalizePath(a);
  const right = normalizePath(b);
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

/** Explicit path overlap between an actions/cache step and a Namespace cache action. */
export function namespacePathsOverlap(
  cacheStep: WorkflowStep,
  namespaceStep: WorkflowStep,
): boolean {
  const actionsPaths = asStrings(cacheStep.with?.path);
  const namespacePaths = asStrings(namespaceStep.with?.path);
  return actionsPaths.some((fromActions) =>
    namespacePaths.some((fromNamespace) => pathOverlaps(fromActions, fromNamespace)),
  );
}

export function usesActionsCacheSaveStep(step: WorkflowStep): boolean {
  return /^actions\/cache(?:\/save)?@/i.test(step.uses ?? "");
}
