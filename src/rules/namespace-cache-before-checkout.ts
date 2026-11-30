import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  checkoutWipesPath,
  usesCheckoutAction,
  usesNamespaceCacheAction,
  workspaceLocalCachePaths,
} from "./shared/namespace-cache-order.ts";
import { jobRunsOnNamespaceRunner } from "./shared/namespace-runs-on.ts";

const meta = {
  id: "namespace-cache-before-checkout",
  severity: "warning",
  confidence: "medium",
  docsPath: "docs/rules/namespace-cache-before-checkout.md",
} satisfies RuleMeta;

export const namespaceCacheBeforeCheckoutRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (job.usesReusableWorkflow || !jobRunsOnNamespaceRunner(job)) {
        return [];
      }
      const cacheSteps = job.steps.filter(usesNamespaceCacheAction);
      if (cacheSteps.length === 0) {
        return [];
      }
      const offenders = cacheSteps.flatMap((cacheStep) => {
        const paths = workspaceLocalCachePaths(cacheStep);
        if (paths.length === 0) {
          return [];
        }
        const checkout = job.steps.find(
          (step, index) => index > job.steps.indexOf(cacheStep) && usesCheckoutAction(step),
        );
        if (!checkout || !paths.some((path) => checkoutWipesPath(checkout, path))) {
          return [];
        }
        return [cacheStep];
      });
      if (offenders.length === 0) {
        return [];
      }
      const first = offenders[0]!;
      return [
        buildDiagnostic(workflow, meta, first.withNode ?? first.usesNode ?? first.node, {
          message: `Job "${job.id}" connects a Namespace cache to workspace paths before a checkout step that can wipe them.`,
          why: "Namespace documents that checkout wipes the workspace directory. A cache connected to a workspace-local path before checkout can lose its contents or stop persisting new writes.",
          suggestion:
            "Run the checkout step before the Namespace cache action. Keep the cached paths and all other steps unchanged.",
          measurementHint:
            "After moving checkout earlier, confirm cached directories still exist after checkout and compare warm run duration and cache-hit behavior.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and move the checkout step before the Namespace cache action. Preserve the cache paths, versions, publication and any secondary checkout with an explicit path outside the cached directories.`,
          score: 58,
        }),
      ];
    });
  },
};
