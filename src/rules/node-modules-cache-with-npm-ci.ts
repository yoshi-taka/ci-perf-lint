import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { shouldFlagNodeModulesCache } from "./shared/node-modules-cache-decision.ts";
import { npmCiIsGuarded } from "./shared/npm-ci-guards.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";
import { isManualCacheStep } from "./shared/workflow-caches.ts";
import { jobIsStaticallyDisabled, stepIsStaticallyDisabled } from "./shared/workflow-jobs.ts";

const meta = {
  id: "node-modules-cache-with-npm-ci",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/node-modules-cache-with-npm-ci.md",
} satisfies RuleMeta;

const nodeModulesPathPattern = /(?:^|\/)node_modules(?:\/|$)/;

function cachePathEntries(step: WorkflowStep): string[] {
  const value = step.with?.path;
  if (typeof value === "string") {
    return value
      .split("\n")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }
  return [];
}

function isNodeModulesPath(entry: string): boolean {
  return nodeModulesPathPattern.test(entry.replaceAll("\\", "/"));
}

/** actions/cache restores, and actions/cache/restore restores; save-only does not. */
function restoresCache(step: WorkflowStep): boolean {
  const uses = (step.uses ?? "").toLowerCase();
  return uses.startsWith("actions/cache@") || uses.startsWith("actions/cache/restore@");
}

function hasNpmCi(run: string): boolean {
  return shellInvocations(run, true).some(
    ([tool, action]) => tool === "npm" && (action === "ci" || action === "clean-install"),
  );
}

function npmCiStepIsGuarded(step: WorkflowStep, cachedPaths: readonly string[]): boolean {
  // A cache-hit condition is the supported way to skip the install on a hit.
  if (/\bcache-hit\b/i.test(step.if ?? "")) {
    return true;
  }
  return npmCiIsGuarded(step.run ?? "", cachedPaths);
}

export const nodeModulesCacheWithNpmCiRule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    const findings: Diagnostic[] = [];

    for (const job of workflow.jobs) {
      if (jobIsStaticallyDisabled(job)) {
        continue;
      }

      const cacheSteps = job.steps.flatMap((step, index) =>
        isManualCacheStep(step) &&
        !stepIsStaticallyDisabled(step) &&
        restoresCache(step) &&
        cachePathEntries(step).some(isNodeModulesPath)
          ? [{ step, index }]
          : [],
      );
      if (cacheSteps.length === 0) {
        continue;
      }

      const cachedPaths = cacheSteps
        .flatMap(({ step }) => cachePathEntries(step))
        .filter(isNodeModulesPath);
      const npmCiSteps = job.steps.flatMap((step, index) =>
        typeof step.run === "string" && !stepIsStaticallyDisabled(step) && hasNpmCi(step.run)
          ? [{ step, index }]
          : [],
      );
      const unguardedNpmCiIndex = npmCiSteps.find(
        ({ step }) => !npmCiStepIsGuarded(step, cachedPaths),
      )?.index;
      const wastedCacheSteps = cacheSteps.filter(
        ({ index }) => unguardedNpmCiIndex !== undefined && index < unguardedNpmCiIndex,
      );

      if (
        !shouldFlagNodeModulesCache({
          restoresNodeModules: wastedCacheSteps.length > 0,
          runsNpmCi: npmCiSteps.length > 0,
          npmCiGuarded: unguardedNpmCiIndex === undefined,
        })
      ) {
        continue;
      }

      const anchor = wastedCacheSteps[0]!.step;
      const paths = [...new Set(cachedPaths)].join(", ");
      const npmCacheAlsoPresent = job.steps
        .filter(isManualCacheStep)
        .flatMap(cachePathEntries)
        .some((entry) => /(?:^|\/)\.npm(?:\/|$)/i.test(entry.replaceAll("\\", "/")));
      findings.push(
        buildDiagnostic(workflow, meta, anchor.withNode ?? anchor.usesNode ?? anchor.node, {
          message: `Job "${job.id}" restores node_modules from cache and then runs npm ci, which deletes node_modules before installing (${paths}).`,
          why: `npm ci removes node_modules first so the install matches the lockfile exactly. A restored node_modules cache is therefore discarded, while its restore and save still cost time and cache quota.${npmCacheAlsoPresent ? " A ~/.npm cache is already present, so only the node_modules entry is redundant." : ""}`,
          suggestion: npmCacheAlsoPresent
            ? "Drop node_modules from the cached paths and keep the npm download cache keyed on the lockfile; npm ci reuses downloaded packages."
            : "Cache the package manager's download cache instead (for example `~/.npm` keyed on the lockfile) and keep npm ci, or remove the node_modules cache. Keep a node_modules cache only with an install guarded by a node_modules existence or cache-hit check.",
          measurementHint:
            "Compare cache restore time plus install time before and after, and confirm dependency resolution and the installed tree are unchanged.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}". Remove the node_modules cache or switch it to the npm download cache, and keep npm ci unguarded unless a node_modules existence or cache-hit guard is intentional. Do not change the lockfile.`,
          score: npmCacheAlsoPresent ? 42 : 58,
          ...(npmCacheAlsoPresent ? { severity: "suggestion" as const } : {}),
        }),
      );
    }

    return findings;
  },
};
