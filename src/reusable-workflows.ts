import { posix } from "node:path";
import type { WorkflowDocument, WorkflowJob } from "./workflow.ts";
import { getTriggerFacts } from "./rules/shared/trigger-facts.ts";

/**
 * Maximum number of workflow levels materialized in a call context,
 * including the root workflow itself. Deliberately the draft bound of 4,
 * even where GitHub's own nesting limit differs.
 */
const MAX_REUSABLE_WORKFLOW_DEPTH = 4;

interface ReusableWorkflowInput {
  readonly raw: unknown;
  readonly literal: boolean;
}

type ReusableWorkflowSecrets =
  | { readonly kind: "inherit" }
  | { readonly kind: "explicit"; readonly keys: readonly string[] }
  | { readonly kind: "none" };

interface ReusableWorkflowMatrixAxis {
  readonly name: string;
  readonly count: number;
}

interface ReusableWorkflowMatrixSummary {
  readonly present: boolean;
  /** Literal axes only; `include`/`exclude` are not axes and no leg count is derived. */
  readonly axes: readonly ReusableWorkflowMatrixAxis[];
}

type ReusableWorkflowReferenceKind = "local" | "remote" | "invalid-local-reference";

type ReusableWorkflowUnresolvedReason =
  "invalid-local-reference" | "missing-target" | "not-callable" | "ambiguous-target";

interface ReusableWorkflowEdge {
  readonly callerPath: string;
  readonly callerDocument: WorkflowDocument;
  readonly callerJobId: string;
  /** Normalized local target, or the raw reference when invalid. */
  readonly calleePath: string;
  readonly calleeRaw: string;
  readonly status: "resolved" | "unresolved";
  readonly unresolvedReason?: ReusableWorkflowUnresolvedReason | undefined;
  readonly resolvedDocument?: WorkflowDocument | undefined;
  readonly inputs: ReadonlyMap<string, ReusableWorkflowInput>;
  readonly secrets: ReusableWorkflowSecrets;
  readonly matrix: ReusableWorkflowMatrixSummary;
}

type ReusableWorkflowExpansionBlockedReason =
  "missing-target" | "not-callable" | "ambiguous-target" | "cycle" | "max-depth";

interface ReusableWorkflowCallContext {
  readonly rootPath: string;
  readonly rootDocument: WorkflowDocument;
  readonly callerPath: string;
  readonly callerJobId: string;
  readonly calleePath: string;
  readonly resolvedDocument?: WorkflowDocument | undefined;
  readonly edge: ReusableWorkflowEdge;
  /** Depth of the callee workflow level; the root is depth 1. */
  readonly depth: number;
  /** Normalized paths from the root through the caller to the callee. */
  readonly chain: readonly string[];
  readonly expanded: boolean;
  readonly expansionBlockedReason?: ReusableWorkflowExpansionBlockedReason | undefined;
  readonly inputs: ReadonlyMap<string, ReusableWorkflowInput>;
  readonly secrets: ReusableWorkflowSecrets;
  readonly matrix: ReusableWorkflowMatrixSummary;
}

export interface ReusableWorkflowGraph {
  /** Unambiguous documents, sorted by normalized relative path. */
  readonly documents: readonly WorkflowDocument[];
  /** Unambiguous documents by normalized relative path. */
  readonly byPath: ReadonlyMap<string, WorkflowDocument>;
  /** Relative paths supplied by more than one distinct document; never resolved. */
  readonly ambiguousPaths: readonly string[];
  /** Every unambiguous document is a potential traversal root, sorted by path. */
  readonly roots: readonly WorkflowDocument[];
  /**
   * Complete unique direct job-level local call edges (remote references
   * are ignored entirely), sorted deterministically. Materializing this
   * list is linear in the number of call jobs; traversal paths are never
   * pre-materialized in the graph.
   */
  readonly calls: readonly ReusableWorkflowEdge[];
  readonly maxDepth: typeof MAX_REUSABLE_WORKFLOW_DEPTH;
  readonly traverse: (
    root: WorkflowDocument | string,
    options?: TraverseReusableWorkflowCallsOptions,
  ) => Generator<ReusableWorkflowCallContext, void, undefined>;
}

interface TraverseReusableWorkflowCallsOptions {
  /** Clamped to 1..MAX_REUSABLE_WORKFLOW_DEPTH; defaults to the draft bound of 4. */
  readonly maxDepth?: number | undefined;
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizeWorkflowPath(value: string): string {
  const slashed = value.trim().replace(/\\/g, "/");
  if (!slashed) {
    return "";
  }
  let normalized = posix.normalize(slashed);
  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  if (normalized === ".") {
    return "";
  }
  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, "");
  }
  return normalized;
}

/** Repository-relative path of a parsed workflow, from `relativePath`. */
function getWorkflowRepositoryPath(workflow: WorkflowDocument): string {
  const relativePath = normalizeWorkflowPath(workflow.relativePath);
  return relativePath || normalizeWorkflowPath(workflow.path);
}

function isReusableWorkflowCallable(workflow: WorkflowDocument): boolean {
  return getTriggerFacts(workflow).hasWorkflowCall;
}

interface ClassifiedReusableWorkflowUses {
  readonly kind: ReusableWorkflowReferenceKind;
  readonly calleePath: string;
}

/**
 * Classify a job-level `uses:` value without any file I/O. Only
 * `./.github/workflows/<filename>.yml|yaml` directly under that folder is
 * a local reference; traversal, absolute, and expression references are
 * invalid, and every other reference is treated as remote.
 */
function classifyReusableWorkflowUses(rawUses: string): ClassifiedReusableWorkflowUses {
  const uses = rawUses.trim();
  if (!uses || uses.includes("${{")) {
    return { kind: "invalid-local-reference", calleePath: uses };
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(uses)) {
    return { kind: "remote", calleePath: uses };
  }
  if (/^[A-Za-z]:[\\/]/.test(uses) || uses.startsWith("/") || uses.startsWith("\\")) {
    return { kind: "invalid-local-reference", calleePath: uses };
  }
  if (uses.startsWith("./")) {
    if (!uses.includes("\\")) {
      const match = /^\.\/\.github\/workflows\/([^/]+)$/.exec(uses);
      const filename = match?.[1];
      const extension = filename ? /^(.+)\.(yml|yaml)$/i.exec(filename) : null;
      const stem = extension?.[1];
      if (filename && extension && stem && stem !== "." && stem !== "..") {
        return { kind: "local", calleePath: `.github/workflows/${filename}` };
      }
    }
    return { kind: "invalid-local-reference", calleePath: uses };
  }
  if (uses.split(/[\\/]/).includes("..") || uses.startsWith(".github/")) {
    return { kind: "invalid-local-reference", calleePath: uses };
  }
  return { kind: "remote", calleePath: uses };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLiteralInput(value: unknown): boolean {
  if (typeof value === "string") {
    return !value.includes("${{");
  }
  return typeof value === "number" || typeof value === "boolean";
}

function isLiteralValue(value: unknown, chain = new Set<object>(), depth = 0): boolean {
  if (isLiteralInput(value) || value === null) {
    return true;
  }
  if (typeof value !== "object" || depth >= 64 || chain.has(value)) {
    return false;
  }
  chain.add(value);
  const literal = Object.values(value).every((item) => isLiteralValue(item, chain, depth + 1));
  chain.delete(value);
  return literal;
}

function inputEntries(job: WorkflowJob): ReadonlyMap<string, ReusableWorkflowInput> {
  const inputs = new Map<string, ReusableWorkflowInput>();
  const withValue = job.raw.with;
  if (!isRecord(withValue)) {
    return inputs;
  }
  for (const key of Object.keys(withValue).sort(compareStrings)) {
    const raw = withValue[key];
    inputs.set(key, { raw, literal: isLiteralInput(raw) });
  }
  return inputs;
}

function secretsSummary(job: WorkflowJob): ReusableWorkflowSecrets {
  const secrets = job.raw.secrets;
  if (typeof secrets === "string" && secrets.trim() === "inherit") {
    return { kind: "inherit" };
  }
  if (isRecord(secrets)) {
    return { kind: "explicit", keys: Object.keys(secrets).sort(compareStrings) };
  }
  return { kind: "none" };
}

function matrixSummary(job: WorkflowJob): ReusableWorkflowMatrixSummary {
  const strategy = job.raw.strategy;
  if (!isRecord(strategy) || !Object.prototype.hasOwnProperty.call(strategy, "matrix")) {
    return { present: false, axes: [] };
  }
  const matrix = strategy.matrix;
  if (!isRecord(matrix)) {
    return { present: true, axes: [] };
  }
  const axes: ReusableWorkflowMatrixAxis[] = [];
  for (const name of Object.keys(matrix).sort(compareStrings)) {
    if (name === "include" || name === "exclude") {
      continue;
    }
    const values = matrix[name];
    if (Array.isArray(values) && values.every((value) => isLiteralValue(value))) {
      axes.push({ name, count: values.length });
    }
  }
  return { present: true, axes };
}

/**
 * Build the reusable-workflow call graph from already-parsed documents.
 * No file I/O and no rule execution.
 *
 * Duplicate `relativePath` values from distinct document objects are
 * ambiguous: neither document is indexed, called, called from, or used
 * as a root, and references to that path stay unresolved. Repeating the
 * same document object is not ambiguous.
 */
export function buildReusableWorkflowGraph(
  workflows: readonly WorkflowDocument[],
): ReusableWorkflowGraph {
  const distinct = [...new Set(workflows)];
  const groups = new Map<string, WorkflowDocument[]>();
  for (const workflow of distinct) {
    const path = getWorkflowRepositoryPath(workflow);
    if (!path) {
      continue;
    }
    const group = groups.get(path);
    if (group) {
      group.push(workflow);
    } else {
      groups.set(path, [workflow]);
    }
  }

  const ambiguousPaths: string[] = [];
  const documents: WorkflowDocument[] = [];
  const byPath = new Map<string, WorkflowDocument>();
  const pathByDocument = new Map<WorkflowDocument, string>();
  for (const path of [...groups.keys()].sort(compareStrings)) {
    const group = groups.get(path)!;
    if (group.length > 1) {
      ambiguousPaths.push(path);
      continue;
    }
    const document = group[0]!;
    documents.push(document);
    byPath.set(path, document);
    pathByDocument.set(document, path);
  }
  const ambiguous = new Set(ambiguousPaths);

  const calls: ReusableWorkflowEdge[] = [];
  for (const callerDocument of documents) {
    const callerPath = pathByDocument.get(callerDocument)!;
    for (const job of callerDocument.jobs) {
      const rawUses = job.raw.uses;
      if (typeof rawUses !== "string" || !rawUses.trim()) {
        continue;
      }
      const calleeRaw = rawUses.trim();
      const classified = classifyReusableWorkflowUses(calleeRaw);
      if (classified.kind === "remote") {
        continue;
      }
      const calleePath = classified.calleePath;
      let status: ReusableWorkflowEdge["status"] = "unresolved";
      let unresolvedReason: ReusableWorkflowUnresolvedReason | undefined;
      let resolvedDocument: WorkflowDocument | undefined;
      if (classified.kind === "invalid-local-reference") {
        unresolvedReason = "invalid-local-reference";
      } else if (ambiguous.has(calleePath)) {
        unresolvedReason = "ambiguous-target";
      } else {
        const target = byPath.get(calleePath);
        if (!target) {
          unresolvedReason = "missing-target";
        } else if (!isReusableWorkflowCallable(target)) {
          unresolvedReason = "not-callable";
        } else {
          status = "resolved";
          resolvedDocument = target;
        }
      }
      calls.push({
        callerPath,
        callerDocument,
        callerJobId: job.id,
        calleePath,
        calleeRaw,
        status,
        unresolvedReason,
        resolvedDocument,
        inputs: inputEntries(job),
        secrets: secretsSummary(job),
        matrix: matrixSummary(job),
      });
    }
  }
  calls.sort(
    (left, right) =>
      compareStrings(left.callerPath, right.callerPath) ||
      compareStrings(left.callerJobId, right.callerJobId) ||
      compareStrings(left.calleeRaw, right.calleeRaw) ||
      compareStrings(left.calleePath, right.calleePath),
  );

  const graph: ReusableWorkflowGraph = {
    documents,
    byPath,
    ambiguousPaths,
    roots: [...documents],
    calls,
    maxDepth: MAX_REUSABLE_WORKFLOW_DEPTH,
    traverse: (root, options) => traverseReusableWorkflowCalls(graph, root, options),
  };
  return graph;
}

function isLocalEdge(edge: ReusableWorkflowEdge): boolean {
  return (
    edge.status === "resolved" ||
    edge.unresolvedReason === "missing-target" ||
    edge.unresolvedReason === "not-callable" ||
    edge.unresolvedReason === "ambiguous-target"
  );
}

const adjacencyCache = new WeakMap<
  ReusableWorkflowGraph,
  ReadonlyMap<string, readonly ReusableWorkflowEdge[]>
>();

function getAdjacency(
  graph: ReusableWorkflowGraph,
): ReadonlyMap<string, readonly ReusableWorkflowEdge[]> {
  const cached = adjacencyCache.get(graph);
  if (cached) {
    return cached;
  }
  const adjacency = new Map<string, ReusableWorkflowEdge[]>();
  for (const edge of graph.calls) {
    if (!isLocalEdge(edge)) {
      continue;
    }
    const outgoing = adjacency.get(edge.callerPath);
    if (outgoing) {
      outgoing.push(edge);
    } else {
      adjacency.set(edge.callerPath, [edge]);
    }
  }
  adjacencyCache.set(graph, adjacency);
  return adjacency;
}

function resolveTraversalDepth(options: TraverseReusableWorkflowCallsOptions | undefined): number {
  const requested = options?.maxDepth;
  if (requested === undefined || !Number.isFinite(requested)) {
    return MAX_REUSABLE_WORKFLOW_DEPTH;
  }
  return Math.min(MAX_REUSABLE_WORKFLOW_DEPTH, Math.max(1, Math.floor(requested)));
}

interface ExpansionState {
  readonly path: string;
  readonly depth: number;
  readonly chain: readonly string[];
}

/**
 * Lazily traverse call contexts for one root, depth-first in deterministic
 * edge order. Nothing is computed until the consumer pulls, and stopping
 * early (break/return) abandons the rest of the traversal.
 *
 * Every distinct chain occurrence is yielded separately: there is no
 * global visited set and no per-edge deduplication, so a direct edge can
 * be expanded along one chain and reported as a cycle along another.
 * The only pruning is chain-local (callee already in this chain) and the
 * depth bound. Internal state is O(depth); however, a consumer that pulls
 * every context from a high-fanout DAG necessarily receives every distinct
 * path occurrence, so cost is output-sensitive rather than pre-materialized.
 * The depth bound alone terminates each branch; the chain check only
 * prevents cyclic re-expansion. Unknown or ambiguous roots yield nothing.
 */
function* traverseReusableWorkflowCalls(
  graph: ReusableWorkflowGraph,
  root: WorkflowDocument | string,
  options?: TraverseReusableWorkflowCallsOptions,
): Generator<ReusableWorkflowCallContext, void, undefined> {
  const maxDepth = resolveTraversalDepth(options);
  const rootPath =
    typeof root === "string" ? normalizeWorkflowPath(root) : getWorkflowRepositoryPath(root);
  const candidate = graph.byPath.get(rootPath);
  if (!candidate) {
    return;
  }
  const rootDocument: WorkflowDocument = candidate;
  const adjacency = getAdjacency(graph);

  function* visit(state: ExpansionState): Generator<ReusableWorkflowCallContext, void, undefined> {
    for (const edge of adjacency.get(state.path) ?? []) {
      const depth = state.depth + 1;
      if (depth > maxDepth) {
        continue;
      }
      let blocked: ReusableWorkflowExpansionBlockedReason | undefined;
      if (edge.status !== "resolved") {
        blocked =
          edge.unresolvedReason === "not-callable" || edge.unresolvedReason === "ambiguous-target"
            ? edge.unresolvedReason
            : "missing-target";
      } else if (state.chain.includes(edge.calleePath)) {
        blocked = "cycle";
      } else if (depth >= maxDepth) {
        blocked = "max-depth";
      }
      const chain = [...state.chain, edge.calleePath];
      yield {
        rootPath,
        rootDocument,
        callerPath: edge.callerPath,
        callerJobId: edge.callerJobId,
        calleePath: edge.calleePath,
        resolvedDocument: edge.resolvedDocument,
        edge,
        depth,
        chain,
        expanded: !blocked,
        expansionBlockedReason: blocked,
        inputs: edge.inputs,
        secrets: edge.secrets,
        matrix: edge.matrix,
      };
      if (!blocked && edge.resolvedDocument) {
        yield* visit({
          path: edge.calleePath,
          depth,
          chain,
        });
      }
    }
  }

  yield* visit({ path: rootPath, depth: 1, chain: [rootPath] });
}
