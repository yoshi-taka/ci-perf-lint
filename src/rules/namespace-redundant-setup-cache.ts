import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  builtInCacheFamilies,
  namespaceCacheCoversFamily,
  namespacePathsOverlap,
  setupBuiltInCacheDisabled,
  usesActionsCacheSaveStep,
  usesNamespaceCacheAction,
} from "./shared/namespace-cache-overlap.ts";
import { jobRunsOnNamespaceRunner } from "./shared/namespace-runs-on.ts";

const meta = {
  id: "namespace-redundant-setup-cache",
  severity: "suggestion",
  confidence: "medium",
  docsPath: "docs/rules/namespace-redundant-setup-cache.md",
} satisfies RuleMeta;

export const namespaceRedundantSetupCacheRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (job.usesReusableWorkflow || !jobRunsOnNamespaceRunner(job)) {
        return [];
      }
      const namespaceSteps = job.steps.filter(usesNamespaceCacheAction);
      if (namespaceSteps.length === 0) {
        return [];
      }
      const firstNamespaceIndex = job.steps.findIndex(usesNamespaceCacheAction);

      const offenders = job.steps.flatMap((step, index) => {
        const label = step.name ?? step.uses ?? `step ${index + 1}`;
        const setupOverlap =
          !setupBuiltInCacheDisabled(step) &&
          index < firstNamespaceIndex &&
          builtInCacheFamilies(step).some((family) =>
            namespaceSteps.some((cacheStep) => namespaceCacheCoversFamily(cacheStep, family)),
          );
        const actionsCacheOverlap =
          usesActionsCacheSaveStep(step) &&
          namespaceSteps.some((cacheStep) => namespacePathsOverlap(step, cacheStep));
        return setupOverlap || actionsCacheOverlap ? [{ step, label }] : [];
      });
      if (offenders.length === 0) {
        return [];
      }
      const anchor = offenders[0]!.step;
      return [
        buildDiagnostic(workflow, meta, anchor.usesNode ?? anchor.node, {
          message: `Job "${job.id}" has caches duplicated by the Namespace cache volume (${offenders.map((entry) => entry.label).join(", ")}).`,
          why: "Namespace Cache Volumes already cover these dependency families or paths. A matching built-in cache or actions/cache save adds a redundant GitHub Actions upload/download and spends shared cache quota without improving reuse.",
          suggestion:
            "Disable the redundant built-in cache or remove the overlapping actions/cache save when the Namespace cache covers the same family or path. Keep it for anything the Namespace cache does not cover, and keep compatibility checks for non-Namespace runners.",
          measurementHint:
            "Compare cache restore/save time, hit behavior and job duration after removing the duplicate. Confirm the Namespace cache still restores the same dependencies and that non-Namespace runners are unaffected.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and remove only the cache configuration that overlaps the Namespace cache. Preserve version inputs, other setup steps, the Namespace cache action, image publication and any path that runs outside Namespace.`,
          score: 44,
        }),
      ];
    });
  },
};
