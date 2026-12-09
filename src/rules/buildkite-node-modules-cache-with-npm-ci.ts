import type { Diagnostic, RuleMeta } from "../types.ts";
import type { RuleContext } from "../rule-engine.ts";
import type { PipelineDocument, PipelineStep } from "../buildkite-workflow.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";
import { buildkitePluginPaths } from "./shared/buildkite-plugins.ts";
import { npmCiIsGuarded } from "./shared/npm-ci-guards.ts";
import { shellInvocations } from "./shared/shell-invocations.ts";

const meta = {
  id: "buildkite-node-modules-cache-with-npm-ci",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/buildkite-node-modules-cache-with-npm-ci.md",
  scope: "buildkite",
} satisfies RuleMeta;

/** Cache plugin base names that restore/save directories (any owner). */
const CACHE_PLUGIN_BASE_NAMES = new Set(["cache", "cacher"]);

function stepText(step: PipelineStep): string {
  return [step.command ?? "", ...(step.commands ?? [])].join("\n");
}

function cachedNodeModulesPaths(step: PipelineStep): string[] {
  return buildkitePluginPaths(step, CACHE_PLUGIN_BASE_NAMES).filter((entry) =>
    entry.replaceAll("\\", "/").split("/").includes("node_modules"),
  );
}

function hasNpmCi(text: string): boolean {
  return shellInvocations(text, true).some(
    ([tool, action]) => tool === "npm" && (action === "ci" || action === "clean-install"),
  );
}

export const buildkiteNodeModulesCacheWithNpmCiRule = {
  meta,
  check(pipeline: PipelineDocument, _context: RuleContext): Diagnostic[] {
    const findings: Diagnostic[] = [];

    for (const step of pipeline.steps) {
      if (step.isWait || step.isBlock || step.isTrigger || step.isGroup) {
        continue;
      }
      if (step.skip === true || step.skip === "true") {
        continue;
      }

      const cachedPaths = cachedNodeModulesPaths(step);
      if (cachedPaths.length === 0) {
        continue;
      }

      const text = stepText(step);
      if (!hasNpmCi(text) || npmCiIsGuarded(text, cachedPaths)) {
        continue;
      }

      const label = step.label ?? step.key ?? "unnamed";
      const paths = [...new Set(cachedPaths)].join(", ");
      findings.push(
        buildDiagnostic(pipeline, meta, step.commandNode ?? step.labelNode ?? step.node, {
          message: `Step "${label}" restores node_modules from cache and runs npm ci, which deletes node_modules before installing (${paths}).`,
          why: "npm ci removes node_modules first so the install matches the lockfile exactly. A restored node_modules cache is therefore discarded, while the cache plugin's restore and save still cost time and storage.",
          suggestion:
            "Cache the package manager's download cache instead (for example `~/.npm` keyed on the lockfile) and keep npm ci, or remove the node_modules cache. Keep a node_modules cache only with an install guarded by a node_modules existence check.",
          measurementHint:
            "Compare cache restore time plus install time before and after, and confirm dependency resolution and the installed tree are unchanged.",
          aiHandoff: `Review ${pipeline.relativePath} step "${label}". Remove node_modules from the cache plugin paths or switch the cache to the npm download cache, and keep npm ci unguarded unless a node_modules existence guard is intentional. Do not change the lockfile.`,
          score: 58,
        }),
      );
    }

    return findings;
  },
};
