import type { RuleContext } from "../rule-engine.ts";
import type { RuleMeta } from "../types.ts";
import type { WorkflowDocument, WorkflowStep } from "../workflow.ts";
import { jobRunsOnAvreaRunner } from "./shared/avrea.ts";
import { buildDiagnostic } from "./shared/diagnostics.ts";

const meta = {
  id: "avrea-docker-cache-url-v2",
  severity: "warning",
  confidence: "high",
  docsPath: "docs/rules/avrea-docker-cache-url-v2.md",
} satisfies RuleMeta;

const avreaDockerAction = /^docker\/(?:build-push-action|bake-action)@/i;

function stringValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string").join("\n");
  }
  return "";
}

function missingUrlV2(step: WorkflowStep): string[] {
  if (!avreaDockerAction.test(step.uses ?? "")) {
    return [];
  }
  const keys: string[] = [];
  for (const key of ["cache-from", "cache-to"]) {
    const value = stringValue(step.with?.[key]);
    const lines = value
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /\btype=gha\b/i.test(line));
    if (lines.some((line) => !/\burl_v2=/i.test(line))) {
      keys.push(key);
    }
  }
  return keys;
}

export const avreaDockerCacheUrlV2Rule = {
  meta,
  check(workflow: WorkflowDocument, _context: RuleContext) {
    return workflow.jobs.flatMap((job) => {
      if (!jobRunsOnAvreaRunner(job)) {
        return [];
      }
      const offenders = job.steps
        .map((step) => ({ step, keys: missingUrlV2(step) }))
        .filter((entry) => entry.keys.length > 0);
      if (offenders.length === 0) {
        return [];
      }
      const first = offenders[0]!.step;
      const keys = [...new Set(offenders.flatMap((entry) => entry.keys))];
      return [
        buildDiagnostic(workflow, meta, first.usesNode ?? first.node, {
          message: `Job "${job.id}" uses the GitHub Actions Docker cache backend without \`url_v2\` on ${keys.map((key) => `\`${key}\``).join(" and ")}.`,
          why: "BuildKit's `type=gha` backend talks to GitHub's cache service by default. On Avrea runners it must point at the colocated cache with `url_v2=https://cache.avrea.com/`; without it, Linux amd64 builds fall back to the slow upstream cache and Linux ARM builds fail.",
          suggestion:
            "Add `url_v2=https://cache.avrea.com/` to every `type=gha` cache-from and cache-to value on Avrea Docker builds.",
          measurementHint:
            "Run the build twice and confirm the second run restores layers from the Avrea cache with the expected hit rate and wall-clock time.",
          aiHandoff: `Review ${workflow.relativePath} job "${job.id}" and add only \`url_v2=https://cache.avrea.com/\` to the literal \`type=gha\` cache inputs. Preserve cache scopes, modes, registry caches, and build arguments.`,
          score: 92,
        }),
      ];
    });
  },
};
