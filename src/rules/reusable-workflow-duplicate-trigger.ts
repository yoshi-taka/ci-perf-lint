import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { getLocation, getNode, getScalarString } from "../workflow.ts";
import { isMap, isNode } from "../yaml/index.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { composeDiagnosticSources } from "../diagnostic-source.ts";
import { findReusableWorkflowPushOverlap } from "./shared/reusable-workflow-push-overlap.ts";
import { getTriggerFacts } from "./shared/trigger-facts.ts";
import { jobHasMatrix } from "./shared/workflow-jobs.ts";
import {
  hasNeeds,
  isLiteralTrue,
  qualifyingHeavyJobIds,
} from "./shared/reusable-workflow-workload.ts";
import type { ReusableWorkflowGraph } from "../reusable-workflows.ts";

const meta = {
  id: "reusable-workflow-duplicate-trigger",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/reusable-workflow-duplicate-trigger.md",
} satisfies RuleMeta;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function calleeDeclaresInputs(callee: WorkflowDocument): boolean {
  const on: unknown = callee.on;
  if (!isRecord(on) || !Object.prototype.hasOwnProperty.call(on, "workflow_call")) {
    return false;
  }
  const workflowCall: unknown = on.workflow_call;
  if (workflowCall === null || workflowCall === undefined) {
    return false;
  }
  if (!isRecord(workflowCall)) {
    return true;
  }
  if (!Object.prototype.hasOwnProperty.call(workflowCall, "inputs")) {
    return false;
  }
  const inputs: unknown = workflowCall.inputs;
  if (!isRecord(inputs)) {
    return true;
  }
  return Object.keys(inputs).length > 0;
}

function calleeHasConcurrency(callee: WorkflowDocument): boolean {
  return Boolean(callee.concurrencyNode) || callee.jobs.some((job) => Boolean(job.concurrencyNode));
}

function normalizePath(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

function getPushNode(workflow: WorkflowDocument) {
  if (workflow.onNode && isMap(workflow.onNode)) {
    const pushPair = workflow.onNode.items.find((item) => getScalarString(item.key) === "push");
    if (pushPair && isNode(pushPair.key)) {
      return pushPair.key;
    }
    return getNode(workflow.onNode, "push") ?? workflow.onNode;
  }
  return workflow.onNode;
}

// Graph-derived adjacency, cached by graph identity only. Entries are
// never mutated after construction and are released with the graph.
const resolvedAdjacencyCache = new WeakMap<
  ReusableWorkflowGraph,
  ReadonlyMap<string, readonly string[]>
>();

function resolvedAdjacencyFor(
  graph: ReusableWorkflowGraph,
): ReadonlyMap<string, readonly string[]> {
  const cached = resolvedAdjacencyCache.get(graph);
  if (cached) {
    return cached;
  }
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.calls) {
    if (edge.status !== "resolved" || !edge.resolvedDocument) {
      continue;
    }
    const targets = adjacency.get(edge.callerPath);
    if (targets) {
      targets.push(edge.calleePath);
    } else {
      adjacency.set(edge.callerPath, [edge.calleePath]);
    }
  }
  resolvedAdjacencyCache.set(graph, adjacency);
  return adjacency;
}

export const reusableWorkflowDuplicateTriggerRule = {
  meta,
  check(workflow: WorkflowDocument, context: RuleContext) {
    const graph = context.reusableWorkflowGraph;
    if (!graph) {
      return [];
    }
    // Early exit before any graph work: without a push trigger on this
    // caller workflow there can be no overlapping-push duplicate route.
    if (!getTriggerFacts(workflow).hasPush) {
      return [];
    }

    const calleeCanReachCaller = (calleePath: string, callerPath: string): boolean => {
      const adjacency = resolvedAdjacencyFor(graph);
      const visited = new Set<string>();
      const stack = [calleePath];
      while (stack.length > 0) {
        const current = stack.pop()!;
        if (current === callerPath) {
          return true;
        }
        if (visited.has(current)) {
          continue;
        }
        visited.add(current);
        stack.push(...(adjacency.get(current) ?? []));
      }
      return false;
    };

    const diagnostics: Diagnostic[] = [];
    const emittedCallerJobs = new Set<string>();
    const heavyJobIdsByCallee = new Map<WorkflowDocument, string[]>();

    for (const edge of graph.calls) {
      if (edge.status !== "resolved" || !edge.resolvedDocument) {
        continue;
      }
      if (
        edge.callerDocument !== workflow &&
        normalizePath(edge.callerPath) !== normalizePath(workflow.relativePath)
      ) {
        continue;
      }
      if (emittedCallerJobs.has(edge.callerJobId)) {
        continue;
      }
      const callee = edge.resolvedDocument;
      if (edge.callerPath === edge.calleePath) {
        continue;
      }
      const job: WorkflowJob | undefined = workflow.jobs.find(
        (candidate) => candidate.id === edge.callerJobId,
      );
      if (!job || !job.usesReusableWorkflow) {
        continue;
      }
      if (job.raw.if !== undefined && !isLiteralTrue(job.raw.if)) {
        continue;
      }
      if (edge.matrix.present || jobHasMatrix(job)) {
        continue;
      }
      if (edge.inputs.size > 0 || hasNeeds(job.raw.needs)) {
        continue;
      }
      if (!getTriggerFacts(callee).hasWorkflowCall || calleeDeclaresInputs(callee)) {
        continue;
      }
      if (calleeHasConcurrency(callee)) {
        continue;
      }
      const witness = findReusableWorkflowPushOverlap(workflow, callee);
      if (!witness) {
        continue;
      }
      let heavyJobIds = heavyJobIdsByCallee.get(callee);
      if (!heavyJobIds) {
        heavyJobIds = qualifyingHeavyJobIds(callee);
        heavyJobIdsByCallee.set(callee, heavyJobIds);
      }
      if (heavyJobIds.length === 0) {
        continue;
      }
      if (calleeCanReachCaller(edge.calleePath, edge.callerPath)) {
        continue;
      }

      const witnessText = witness === "*" ? "pushes on any branch" : `pushes to "${witness}"`;
      const heavyText = heavyJobIds
        .slice(0, 3)
        .map((id) => `"${id}"`)
        .join(", ");
      const diagnostic = buildDiagnostic(workflow, meta, getNode(job.node, "uses") ?? job.node, {
        message:
          `Job "${job.id}" calls "${callee.relativePath}" on ${witnessText}, but that workflow also ` +
          `runs directly on ${witnessText} and contains unconditional heavy work (job ${heavyText}), ` +
          `so one push can create two execution routes that may repeat build/test work.`,
        why:
          "The callee's own push trigger starts it independently, while this caller's push trigger " +
          "also invokes it for the same branch witness. GitHub does not deduplicate the two runs. " +
          "The routes need not use identical secrets, permissions, or runner/runtime configuration, " +
          "so this does not claim the runs are identical; the expensive work may nevertheless be repeated.",
        suggestion:
          "Review whether the called workflow needs its own push trigger when callers already invoke it on overlapping pushes, or whether callers should stop invoking it on those pushes. Keep the validation, release gates, and publication behavior each route is responsible for.",
        measurementHint:
          "Measure the number of runs and total runner minutes for the same push commit before and after the change, and confirm required checks and any release or publication steps still complete from the intended route.",
        aiHandoff:
          `Review job "${job.id}" in ${workflow.relativePath} and the push trigger in ${callee.relativePath}. ` +
          "Preserve required checks, release gates, the triggering SHA, and publication behavior; do not " +
          "assume both routes use identical secrets or permissions, and do not delete release validation " +
          "without confirming another route still provides it. Verify which route should own the push validation.",
        score: 62,
      });

      diagnostics.push({
        ...diagnostic,
        source: composeDiagnosticSources(diagnostic.source, {
          kind: "workflow",
          workflowPath: callee.relativePath,
          location: getLocation(callee, getPushNode(callee)),
        }),
      });
      emittedCallerJobs.add(edge.callerJobId);
    }

    return diagnostics;
  },
};
