import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { ReusableWorkflowGraph } from "../reusable-workflows.ts";
import type { WorkflowDocument, WorkflowJob } from "../workflow.ts";
import { getLocation, getNode } from "../workflow.ts";
import { composeDiagnosticSources } from "../diagnostic-source.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { getWorkflowFacts } from "./shared/workflow-analysis.ts";
import { workflowLooksReleaseLike } from "./shared/workflow-jobs.ts";
import { jobIsKnownSideEffectOnly } from "./shared/lightweight-checks.ts";
import { stepConditionIsStaticallyDisabled } from "./shared/step-disabled-decision.ts";
import { assessReusableWorkflowValidation } from "./shared/reusable-workflow-validation.ts";

const meta = {
  id: "reusable-workflow-missing-concurrency",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/reusable-workflow-missing-concurrency.md",
} satisfies RuleMeta;

type CallEdge = ReusableWorkflowGraph["calls"][number];
interface Subtree {
  safe: boolean;
  /** One unprotected heavy-work witness; safety still covers all siblings. */
  witness?: readonly WorkflowDocument[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function acceptsPrUpdates(workflow: WorkflowDocument): boolean {
  const on = workflow.on;
  if (typeof on === "string") {
    return on === "pull_request";
  }
  if (Array.isArray(on)) {
    return on.every((event) => typeof event === "string") && on.includes("pull_request");
  }
  if (!isRecord(on) || !Object.hasOwn(on, "pull_request")) {
    return false;
  }
  const pr = on.pull_request;
  if (pr === null || pr === undefined) {
    return true;
  }
  if (!isRecord(pr)) {
    return false;
  }
  return (
    !Object.hasOwn(pr, "types") ||
    (Array.isArray(pr.types) &&
      pr.types.every((type) => typeof type === "string") &&
      pr.types.includes("synchronize"))
  );
}

function disabled(job: WorkflowJob): boolean {
  return stepConditionIsStaticallyDisabled({
    scalarIfFalse: job.raw.if === false,
    condition: typeof job.raw.if === "string" ? job.raw.if : undefined,
  });
}

function hasCallInputs(workflow: WorkflowDocument): boolean {
  if (!isRecord(workflow.on)) {
    return false;
  }
  const call = workflow.on.workflow_call;
  if (call === null || call === undefined) {
    return false;
  }
  if (!isRecord(call)) {
    return true;
  }
  if (!Object.hasOwn(call, "inputs")) {
    return false;
  }
  return !isRecord(call.inputs) || Object.keys(call.inputs).length > 0;
}

function callerLocationNode(workflow: WorkflowDocument, job: WorkflowJob) {
  const uses = getNode(job.node, "uses");
  // YAML aliases can share the first job's map/uses node. Keep diagnostics
  // attached to the distinct call site, not another job's anchor definition.
  if (
    uses &&
    (!job.idNode || getLocation(workflow, uses).line >= getLocation(workflow, job.idNode).line)
  ) {
    return uses;
  }
  return job.idNode ?? job.node;
}

function inspectCallTree(
  graph: ReusableWorkflowGraph,
  context: RuleContext,
  edges: ReadonlyMap<WorkflowDocument, ReadonlyMap<string, CallEdge>>,
) {
  const evidence = new Map<WorkflowDocument, ReturnType<typeof assessReusableWorkflowValidation>>();
  const completed = new Map<WorkflowDocument, Map<string, Subtree>>();
  return async function inspect(
    workflow: WorkflowDocument,
    depth: number,
    ancestors: readonly WorkflowDocument[],
    inheritedProtection: boolean,
  ): Promise<Subtree> {
    if (depth > graph.maxDepth || ancestors.includes(workflow) || hasCallInputs(workflow)) {
      return { safe: false };
    }
    const key = `${depth}:${Number(inheritedProtection)}`;
    const known = completed.get(workflow)?.get(key);
    if (known) {
      return known;
    }
    let assessment = evidence.get(workflow);
    if (!assessment) {
      assessment = assessReusableWorkflowValidation(workflow, context);
      evidence.set(workflow, assessment);
    }
    const direct = await assessment;
    if (!direct.safe) {
      return { safe: false };
    }
    const protectedPath = inheritedProtection || Boolean(workflow.concurrencyNode);
    let witness: readonly WorkflowDocument[] | undefined =
      direct.heavy && !protectedPath ? [workflow] : undefined;
    for (const job of workflow.jobs) {
      if (!job.usesReusableWorkflow || disabled(job)) {
        continue;
      }
      const edge = edges.get(workflow)?.get(job.id);
      // External calls are absent from the local graph. A protected opaque
      // sibling still cannot be declared safe to cancel with its parent.
      if (edge?.status !== "resolved" || !edge.resolvedDocument || edge.inputs.size > 0) {
        return { safe: false };
      }
      const child = await inspect(
        edge.resolvedDocument,
        depth + 1,
        [...ancestors, workflow],
        protectedPath || Boolean(job.concurrencyNode),
      );
      if (!child.safe) {
        return { safe: false };
      }
      if (!witness && child.witness) {
        witness = [workflow, ...child.witness];
      }
    }
    const result = { safe: true, witness };
    let cache = completed.get(workflow);
    if (!cache) {
      cache = new Map();
      completed.set(workflow, cache);
    }
    // Only completed safe subtrees are reusable: cycles and truncation never
    // enter this cache. No pending promise can await itself through a cycle.
    cache.set(key, result);
    return result;
  };
}

export const reusableWorkflowMissingConcurrencyRule = {
  meta,
  async check(workflow: WorkflowDocument, context: RuleContext): Promise<Diagnostic[]> {
    const graph = context.reusableWorkflowGraph;
    if (!graph || !acceptsPrUpdates(workflow) || workflow.concurrencyNode) {
      return [];
    }
    const facts = getWorkflowFacts(workflow);
    if (
      facts.looksReleaseLike ||
      workflow.jobs.some(
        (job) =>
          !disabled(job) &&
          (workflowLooksReleaseLike(workflow, job) || jobIsKnownSideEffectOnly(job)),
      )
    ) {
      return [];
    }
    // Keep the existing workflow-level finding when its normal gates cover
    // this workflow; do not report the same omission under two rule IDs.
    if (facts.isHeavyWorkflow && !facts.hasConcurrency) {
      return [];
    }
    const edges = new Map<WorkflowDocument, Map<string, CallEdge>>();
    for (const edge of graph.calls) {
      let calls = edges.get(edge.callerDocument);
      if (!calls) {
        calls = new Map();
        edges.set(edge.callerDocument, calls);
      }
      calls.set(edge.callerJobId, edge);
    }
    const inspect = inspectCallTree(graph, context, edges);
    const findings: Diagnostic[] = [];
    for (const job of workflow.jobs) {
      if (!job.usesReusableWorkflow || disabled(job) || job.concurrencyNode) {
        continue;
      }
      if (job.raw.if !== undefined && typeof job.raw.if !== "string" && job.raw.if !== true) {
        continue;
      }
      const condition = typeof job.raw.if === "string" ? job.raw.if : "";
      // Change-filter outputs can gate real PR work. Event/input-dependent
      // conditions may instead make a call unreachable on PR updates.
      if (/\b(?:github|inputs)\b/i.test(condition)) {
        continue;
      }
      const edge = edges.get(workflow)?.get(job.id);
      if (
        edge?.status !== "resolved" ||
        !edge.resolvedDocument ||
        edge.inputs.size > 0 ||
        edge.matrix.present
      ) {
        continue;
      }
      if (edge.resolvedDocument.concurrencyNode) {
        continue;
      }
      const subtree = await inspect(edge.resolvedDocument, 2, [workflow], false);
      if (!subtree.safe || !subtree.witness) {
        continue;
      }
      const leaf = subtree.witness.at(-1)!;
      const diagnostic = buildDiagnostic(workflow, meta, callerLocationNode(workflow, job), {
        message: `Job "${job.id}" reaches expensive validation in "${leaf.relativePath}" without concurrency protection on that call path.`,
        why:
          "The PR caller contains little visible work, but its local reusable workflows run build/test validation. " +
          "A later PR update can start another invocation while superseded validation keeps occupying runners. " +
          "This reports a configured protection gap, not measured overlap or proof that all validation code is safe to interrupt.",
        suggestion:
          "Review job-level concurrency on the PR caller, keyed by workflow, PR and job identity. " +
          "Cancel only superseded validation after checking side effects and required checks. " +
          "Do not add a canceling group inside shared reusable workflows or apply it to publication/release gates.",
        measurementHint:
          "Update a PR while validation is running and compare superseded jobs and runner minutes. " +
          "Verify the newest required checks finish, unrelated PRs remain independent, and publication is unchanged.",
        aiHandoff:
          `Review only job "${job.id}" in ${workflow.relativePath}, which calls ${edge.calleePath}. ` +
          "Confirm interrupted scripts and dependencies only affect disposable validation state before adding concurrency. " +
          "Preserve required checks and unique workflow/PR/job identities; leave shared callees, release callers, " +
          "publication, deployment and report-storage writes unchanged. Never cancel the whole workflow indiscriminately.",
        score: 58,
      });
      findings.push({
        ...diagnostic,
        source: composeDiagnosticSources(
          diagnostic.source,
          ...subtree.witness.map((document) => ({
            kind: "workflow" as const,
            workflowPath: document.relativePath,
            location: getLocation(document, document.jobsNode ?? document.nameNode),
          })),
        ),
      });
    }
    return findings;
  },
};
