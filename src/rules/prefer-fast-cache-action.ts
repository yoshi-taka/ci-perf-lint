import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shouldPreferFastCacheAction } from "./shared/fast-cache-action-decision.ts";
import {
  jobAllowsActionsCacheRestore,
  jobAllowsActionsCacheSave,
} from "./shared/workflow-caches.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "prefer-fast-cache-action",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/prefer-fast-cache-action.md",
} satisfies RuleMeta;

type CacheActionKind = "restore" | "save" | "both";

function cacheActionKind(uses: string | undefined): CacheActionKind | undefined {
  const action = uses?.toLowerCase() ?? "";
  if (action.startsWith("actions/cache@")) {
    return "both";
  }
  if (action.startsWith("actions/cache/restore@")) {
    return "restore";
  }
  if (action.startsWith("actions/cache/save@")) {
    return "save";
  }
  return undefined;
}

function isFastCacheActionStep(uses: string | undefined): boolean {
  const action = uses?.toLowerCase() ?? "";
  return (
    action.startsWith("yoshi-taka/fast-cache-action@") ||
    action.startsWith("yoshi-taka/fast-cache-action/")
  );
}

function cacheActionRunsUnderMode(
  workflow: WorkflowDocument,
  job: Parameters<typeof jobAllowsActionsCacheRestore>[1],
  kind: CacheActionKind,
): boolean {
  if (kind === "restore") {
    return jobAllowsActionsCacheRestore(workflow, job);
  }
  if (kind === "save") {
    return jobAllowsActionsCacheSave(workflow, job);
  }
  return jobAllowsActionsCacheRestore(workflow, job) || jobAllowsActionsCacheSave(workflow, job);
}

export const preferFastCacheActionRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }
      if (job.steps.some((step) => isFastCacheActionStep(step.uses))) {
        continue;
      }

      const cacheSteps = job.steps.filter((step) => {
        if (stepIsStaticallyDisabled(step)) {
          return false;
        }
        return cacheActionKind(step.uses) !== undefined;
      });
      const offenders = cacheSteps.filter((step) => {
        const kind = cacheActionKind(step.uses);
        return kind !== undefined && cacheActionRunsUnderMode(workflow, job, kind);
      });
      if (
        !shouldPreferFastCacheAction({
          usesCacheAction: cacheSteps.length > 0,
          cacheActionRunsUnderMode: offenders.length > 0,
          usesFastCacheAction: job.steps.some((step) => isFastCacheActionStep(step.uses)),
        })
      ) {
        continue;
      }

      const actions = [...new Set(offenders.map((step) => step.uses ?? ""))].sort();
      const anchor = offenders[0]!;
      findings.push(
        buildDiagnostic(workflow, meta, anchor.usesNode ?? anchor.node, {
          message: `Job "${job.id}" uses ${actions.map((action) => `\`${action}\``).join(", ")}.`,
          why: "Fast Cache Action is a streaming replacement for actions/cache with the same `with:` options and outputs, including the /restore and /save sub-actions. Its restore benchmarks report shorter restore times than actions/cache; the actual gain depends on archive size, cache state and runner. It also supports macOS, Linux and Windows. Verify compatibility and measure your workload before switching.",
          suggestion:
            "Consider replacing actions/cache with yoshi-taka/fast-cache-action (or its /restore and /save sub-actions) while keeping the same paths, keys, restore-keys, cache-hit conditions and outputs. Pin a reviewed release and verify that the runner platform and cache compatibility match your workflow before switching.",
          measurementHint:
            "Compare restore/save duration and total job time with the same keys, paths, runner and cache state. Verify cache-hit outputs and restored files on each supported runner.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and the ${actions.join(", ")} steps. Replace them with yoshi-taka/fast-cache-action or its /restore and /save sub-actions only after checking platform support, preserving inputs, outputs, cache-hit conditions and existing cache behavior. Do not change cache keys or paths.`,
          score: 44,
        }),
      );
    }

    return findings;
  },
};
