import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import {
  cacheFamilies,
  installedFamilies,
  usesNamespaceCacheAction,
} from "./shared/namespace-cache-order.ts";
import { jobRunsOnNamespaceRunner } from "./shared/namespace-runs-on.ts";

const meta = {
  id: "namespace-cache-after-install",
  severity: "suggestion",
  confidence: "medium",
  docsPath: "docs/rules/namespace-cache-after-install.md",
} satisfies RuleMeta;

const labels = {
  npm: "npm",
  pnpm: "pnpm",
  yarn: "Yarn",
  bun: "Bun",
  go: "Go",
  rust: "Cargo",
  python: "Python",
  java: "Java/Gradle",
  ruby: "Bundler",
  php: "Composer",
} as const;

export const namespaceCacheAfterInstallRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (job.usesReusableWorkflow || !jobRunsOnNamespaceRunner(job)) {
        return [];
      }
      const offenders = job.steps.flatMap((cacheStep, cacheIndex) => {
        if (!usesNamespaceCacheAction(cacheStep)) {
          return [];
        }
        const families = cacheFamilies(cacheStep);
        if (families.length === 0) {
          return [];
        }
        const earlierFamilies = new Set(job.steps.slice(0, cacheIndex).flatMap(installedFamilies));
        const matched = families.filter((family) => earlierFamilies.has(family));
        if (matched.length === 0) {
          return [];
        }
        const alreadyCached = job.steps
          .slice(0, cacheIndex)
          .filter(usesNamespaceCacheAction)
          .flatMap(cacheFamilies);
        const fresh = matched.filter((family) => !alreadyCached.includes(family));
        return fresh.length > 0 ? [{ cacheStep, fresh }] : [];
      });
      if (offenders.length === 0) {
        return [];
      }
      const first = offenders[0]!;
      const names = [...new Set(offenders.flatMap((entry) => entry.fresh))]
        .map((family) => labels[family])
        .join(", ");
      return [
        buildDiagnostic(workflow, meta, first.cacheStep.usesNode ?? first.cacheStep.node, {
          message: `Job "${job.id}" connects the Namespace ${names} cache after the dependency install step.`,
          why: "The cache action links cacheable directories to the Cache Volume. When dependencies are installed before that link exists, the install cannot populate or reuse the cached directory and the run pays full download cost.",
          suggestion: `Move the Namespace cache action before the ${names} install step, after checkout and toolchain setup. Keep all cached paths and install commands unchanged.`,
          measurementHint:
            "Compare dependency download time and cache-hit output on a warm run after moving the cache step earlier, and confirm build and test results are unchanged.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and move the Namespace cache action before the matching install step, keeping checkout and toolchain setup ahead of it. Preserve install commands, cache modes, versions, publication and any other cache steps.`,
          score: 49,
        }),
      ];
    });
  },
};
