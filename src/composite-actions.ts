import path from "node:path";
import { parseCiYaml } from "./ci-yaml.ts";
import type { AnyWorkflowDocument } from "./ci-types.ts";
import { markNodeOrigins } from "./node-origin.ts";
import { readTextFile } from "./read-text-file.ts";
import { parseCompositeActionSteps, type WorkflowStep } from "./workflow.ts";
import { isMap, LineCounter } from "./yaml/index.ts";

const MAX_COMPOSITE_DEPTH = 10;

interface ExpansionState {
  repoRoot: string;
  cache: Map<string, WorkflowStep[] | null>;
  expanded: Set<string>;
}

/** Repo-root-relative directory of a local `uses: ./...` or `$/...` reference. */
function localActionPath(uses: string): string | undefined {
  const prefix = uses.startsWith("./") ? "./" : uses.startsWith("$/") ? "$/" : undefined;
  if (!prefix) {
    return undefined;
  }
  const normalized = path.posix.normalize(uses.slice(prefix.length)).replace(/\/+$/, "");
  if (
    !normalized ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    path.posix.isAbsolute(normalized)
  ) {
    return undefined;
  }
  return normalized;
}

async function loadCompositeAction(
  state: ExpansionState,
  actionPath: string,
): Promise<WorkflowStep[] | null> {
  const cached = state.cache.get(actionPath);
  if (cached !== undefined) {
    return cached;
  }

  for (const fileName of ["action.yml", "action.yaml"]) {
    const relativePath = path.posix.join(actionPath, fileName);
    let source: string;
    try {
      source = await readTextFile(path.join(state.repoRoot, relativePath));
    } catch {
      continue;
    }

    const lineCounter = new LineCounter();
    try {
      const document = parseCiYaml(source, "github-actions", lineCounter);
      if (document.errors.length > 0 || !document.contents || !isMap(document.contents)) {
        continue;
      }
      const steps = parseCompositeActionSteps(document.contents);
      if (steps.length === 0) {
        continue;
      }
      markNodeOrigins(document.contents, { path: relativePath, lineCounter, text: source });
      state.cache.set(actionPath, steps);
      return steps;
    } catch {
      continue;
    }
  }

  state.cache.set(actionPath, null);
  return null;
}

async function expandSteps(
  state: ExpansionState,
  steps: readonly WorkflowStep[],
  chain: ReadonlySet<string>,
  depth: number,
): Promise<WorkflowStep[]> {
  if (depth > MAX_COMPOSITE_DEPTH) {
    return [...steps];
  }

  const expanded: WorkflowStep[] = [];
  for (const step of steps) {
    const actionPath = step.uses ? localActionPath(step.uses) : undefined;
    if (!actionPath || chain.has(actionPath) || state.expanded.has(actionPath)) {
      expanded.push(step);
      continue;
    }

    const compositeSteps = await loadCompositeAction(state, actionPath);
    if (!compositeSteps) {
      expanded.push(step);
      continue;
    }
    // Audit each composite action once per repository; repeated callers would
    // otherwise report the same action location for every caller.
    state.expanded.add(actionPath);

    expanded.push(
      ...(await expandSteps(state, compositeSteps, new Set([...chain, actionPath]), depth + 1)),
    );
  }
  return expanded;
}

/**
 * Inline same-repository composite action steps into their calling jobs.
 * Only referenced actions are read, and only `runs.using: composite` expands.
 */
export async function expandCompositeActionSteps(
  documents: AnyWorkflowDocument[],
  repoRoot: string,
): Promise<AnyWorkflowDocument[]> {
  const state: ExpansionState = { repoRoot, cache: new Map(), expanded: new Set() };

  for (const document of documents) {
    if (document.kind !== "github-actions") {
      continue;
    }
    for (const job of document.jobs) {
      if (job.usesReusableWorkflow) {
        continue;
      }
      job.steps = await expandSteps(state, job.steps, new Set(), 0);
    }
  }

  return documents;
}

/**
 * Local composite action steps for one caller reference, for rules that need
 * caller-specific side effects (such as GITHUB_ENV writes) even when the
 * action's diagnostic locations were already audited once elsewhere.
 */
export async function localCompositeActionSteps(
  repoRoot: string,
  uses: string | undefined,
): Promise<WorkflowStep[]> {
  const actionPath = uses ? localActionPath(uses) : undefined;
  if (!actionPath) {
    return [];
  }
  const state: ExpansionState = { repoRoot, cache: new Map(), expanded: new Set() };
  const steps = await loadCompositeAction(state, actionPath);
  if (!steps) {
    return [];
  }
  state.expanded.add(actionPath);
  return expandSteps(state, steps, new Set([actionPath]), 0);
}
